import { useState, useEffect, useCallback, useContext, createContext, startTransition, useRef } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import io from 'socket.io-client'
import toast from 'react-hot-toast'
import useUser from '@/hooks/useUser'
import { mergeMessages } from '@/lib/chatMessages'

const SOCKET_SERVER_URL = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:9667'
const ANSWER_TIMEOUT_MS = 10000

const MultiplayerContext = createContext(null)

export const useMultiplayer = () => {
  const context = useContext(MultiplayerContext)
  if (!context) throw new Error('useMultiplayer must be used within a MultiplayerProvider')
  return context
}

const initialGameState = {
  isActive: false,
  settings: null,
  round: 0,
  artifact: null,
  scores: {},
  guesses: {},
  players: {},
  playerStatuses: {},
  roundResults: null,
  finalScores: null,
  phase: 'lobby', // lobby, waiting-for-round, guessing, round-summary, game-summary
  gameHistory: [],
  disconnectCountdown: null,
  isForfeitWin: false,
  winnerId: null,
}

const statusesOf = players =>
  Object.fromEntries(Object.entries(players || {}).map(([id, p]) => [id, p.status || 'active']))

const getAnonymousId = () => {
  let id = sessionStorage.getItem('ag_anonymousUserId')
  if (!id) {
    id = `anonymous_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`
    sessionStorage.setItem('ag_anonymousUserId', id)
  }
  return id
}

export const MultiplayerProvider = ({ children }) => {
  const router = useRouter()
  const { user, isAdmin } = useUser()

  const [socket, setSocket] = useState(null)
  const [isConnected, setIsConnected] = useState(false)
  const [isRegistered, setIsRegistered] = useState(false)
  const [maintenanceMode, setMaintenanceMode] = useState(false) // "renovation" screen (shadow ban)
  const [lobbies, setLobbies] = useState([])
  const [currentLobbyId, setCurrentLobbyId] = useState(null) // set once the server confirms we're in
  const [lobbyClients, setLobbyClients] = useState([])
  const [lobbyJoinStatus, setLobbyJoinStatus] = useState('idle') // idle, pending, failed
  const [isLeaving, setIsLeaving] = useState(false)
  const [chatMessages, setChatMessages] = useState([])
  const [globalUsers, setGlobalUsers] = useState([]) // [{ userId, username }]
  const [gameState, setGameState] = useState(initialGameState)
  const [revealImage, setRevealImage] = useState(false)

  // What socket listeners need to read, always current
  const lobbyIdRef = useRef(null)
  const latest = useRef({})
  useEffect(() => { latest.current = { router, user, isAdmin } })

  const enterLobby = useCallback(lobbyId => {
    if (lobbyIdRef.current !== lobbyId) {
      setChatMessages([])
      setLobbyClients([])
    }
    lobbyIdRef.current = lobbyId
    setCurrentLobbyId(lobbyId)
  }, [])

  const exitLobby = useCallback(() => {
    enterLobby(null)
    setGameState(initialGameState)
    setRevealImage(false)
    sessionStorage.removeItem('ag_gameActive')
  }, [enterLobby])

  // --- The connection ---
  // One socket per identity: it is replaced when someone logs in or out, and
  // otherwise reconnects by itself. Nothing else may open one.
  const identity = !user ? null : user.isLoggedIn ? user._id : 'anonymous'

  useEffect(() => {
    if (!identity) return
    const isGuest = identity === 'anonymous'
    let retryTimer = null
    let failures = 0
    const reconnectIn = ms => {
      clearTimeout(retryTimer)
      retryTimer = setTimeout(() => s.disconnect().connect(), ms)
    }

    const s = io(SOCKET_SERVER_URL, {
      path: '/ag/socket.io/',
      // Runs before every connection attempt, so reconnecting gets a new token
      auth: send => {
        if (isGuest) return send({})
        axios.post('/api/socket-token').then(res => send({ token: res.data.token }), () => send({}))
      },
    })

    // All updates go through transitions, which keeps them in order
    const on = (event, handler) => s.on(event, data => startTransition(() => handler(data || {})))
    const updateGame = change => setGameState(prev => ({ ...prev, ...(typeof change === 'function' ? change(prev) : change) }))
    const goTo = path => { if (latest.current.router.asPath !== path) latest.current.router.push(path) }

    on('connect', () => {
      setIsConnected(true)
      const { user, isAdmin } = latest.current
      const id = isGuest ? getAnonymousId() : identity
      s.emit('register-client', isGuest ? { userId: id, username: id } : { userId: id, username: user?.username, isAdmin })
      reconnectIn(15000) // unless the server answers
    })

    on('client-registered', () => {
      failures = 0
      clearTimeout(retryTimer)
      setIsRegistered(true)
      setLobbyJoinStatus('idle')
      s.emit('list-lobbies')
      if (isGuest) s.emit('join-global-chat')
      // Back after a dropped connection: return to our room or game
      if (lobbyIdRef.current) s.emit('join', { lobby: lobbyIdRef.current })
    })

    on('register-failed', () => {
      failures += 1
      if (failures === 4) toast.error('Having trouble connecting to multiplayer. Still trying.')
      reconnectIn(Math.min(30000, failures * 1500))
    })

    // Room and game stay on screen: a short drop is resumed when we're back
    on('disconnect', reason => {
      if (reason === 'io server disconnect') s.connect() // the one case it won't retry by itself
      setIsConnected(false)
      setIsRegistered(false)
      setLobbyJoinStatus('idle')
      if (reason !== 'io client disconnect') clearTimeout(retryTimer)
    })

    on('mp-maintenance', () => setMaintenanceMode(true))

    on('global-user-count-update', users => setGlobalUsers(Array.isArray(users) ? users : []))

    // --- Rooms ---
    on('update-lobbies', ({ type, lobbies, lobby, lobbyId }) => {
      if (type === 'list') setLobbies(lobbies || [])
      if (type === 'delete') setLobbies(prev => prev.filter(l => l._id !== lobbyId))
      if ((type === 'create' || type === 'update') && lobby) {
        setLobbies(prev => prev.some(l => l._id === lobby._id) ? prev.map(l => l._id === lobby._id ? lobby : l) : [...prev, lobby])
      }
    })

    on('clients', ({ lobby, clients }) => {
      if (!lobby || lobby === lobbyIdRef.current) setLobbyClients(clients || [])
    })

    on('join-successful', ({ lobbyId, clients }) => {
      if (!lobbyId) return
      enterLobby(lobbyId)
      if (clients) setLobbyClients(clients)
      setLobbyJoinStatus('idle')
      // Any game we remember is over by now, but let people finish reading the result
      setGameState(prev => prev.phase === 'game-summary' ? prev : initialGameState)
      sessionStorage.removeItem('ag_gameActive')
      goTo(`/multiplayer/${lobbyId}`)
    })

    on('rejoin-successful', ({ lobbyId, clients, gameState: game }) => {
      if (!lobbyId || !game) return
      enterLobby(lobbyId)
      if (clients) setLobbyClients(clients)
      setLobbyJoinStatus('idle')
      setGameState({ ...initialGameState, ...game, playerStatuses: statusesOf(game.players) })
      setRevealImage(!!game.imageIsRevealed)
      setChatMessages(game.chatHistory || [])
      sessionStorage.setItem('ag_gameActive', 'true')
      goTo(`/multiplayer/${lobbyId}`)
    })

    on('lobby-error', ({ code, message }) => {
      toast.error(message || 'Something went wrong with this lobby.')
      setLobbyJoinStatus('failed')
      // These two leave us where we are. Any other error means we're not in the room
      if (lobbyIdRef.current && ['settings', 'rate-limited'].includes(code)) return setLobbyJoinStatus('idle')
      exitLobby()
      if (latest.current.router.pathname === '/multiplayer/[lobbyid]') goTo('/multiplayer')
    })

    // --- Chat ---
    on('chat-history', ({ lobby, messages }) => {
      if (lobby && lobby === lobbyIdRef.current) setChatMessages(prev => mergeMessages(prev, messages || []))
    })
    on('chat', message => {
      if (message.lobby && message.lobby === lobbyIdRef.current) setChatMessages(prev => mergeMessages(prev, [message]))
    })
    on('chat-message-deleted', ({ id }) => setChatMessages(prev => prev.filter(m => m.id !== id)))
    on('chat-error', ({ message }) => { if (message) toast.error(message) })

    // --- Game ---
    on('game-started', ({ settings, players }) => {
      setGameState({ ...initialGameState, isActive: true, settings, players: players || {}, playerStatuses: statusesOf(players), phase: 'waiting-for-round' })
      sessionStorage.setItem('ag_gameActive', 'true')
    })

    on('new-round', ({ round, artifact, scores, players }) => {
      setRevealImage(false)
      updateGame(prev => ({
        isActive: true,
        phase: 'guessing',
        round,
        artifact,
        scores: scores || prev.scores,
        players: players || prev.players,
        playerStatuses: statusesOf(players || prev.players),
        guesses: {},
        roundResults: null,
        finalScores: null,
        remainingTime: null,
      }))
    })

    on('reveal_image', () => setRevealImage(true))

    on('player-guessed', ({ guesses }) => updateGame(prev => prev.phase === 'guessing' ? { guesses: guesses || {} } : {}))

    on('round-summary', summary => updateGame(prev => ({
      phase: 'round-summary',
      roundResults: summary,
      scores: summary.scores,
      artifact: null,
      players: summary.players || prev.players,
      playerStatuses: summary.players ? statusesOf(summary.players) : prev.playerStatuses,
      gameHistory: [...prev.gameHistory.filter(h => h.round !== summary.round), summary],
    })))

    on('game-summary', summary => {
      updateGame(prev => ({
        isActive: false,
        phase: 'game-summary',
        finalScores: summary.finalScores,
        settings: summary.settings || prev.settings,
        players: summary.players || prev.players,
        playerStatuses: statusesOf(summary.players || prev.players),
        gameHistory: summary.gameHistory || prev.gameHistory,
        isForfeitWin: !!summary.forfeitWin,
        winnerId: summary.winnerId || null,
        roundResults: null,
        artifact: null,
        guesses: {},
        disconnectCountdown: null,
      }))
      sessionStorage.removeItem('ag_gameActive')
    })

    on('game-error', ({ message }) => { if (message) toast.error(message) })

    on('player-disconnected', ({ userId, username, countdownDuration }) => updateGame(prev => ({
      playerStatuses: { ...prev.playerStatuses, [userId]: 'disconnected' },
      disconnectCountdown: { userId, username, remaining: countdownDuration },
    })))
    const settled = status => ({ userId }) => updateGame(prev => ({
      playerStatuses: { ...prev.playerStatuses, [userId]: status },
      disconnectCountdown: prev.disconnectCountdown?.userId === userId ? null : prev.disconnectCountdown,
    }))
    on('player-reconnected', settled('active'))
    on('player-forfeited', settled('forfeited'))

    setSocket(s)

    return () => {
      clearTimeout(retryTimer)
      s.off()
      s.disconnect()
      setSocket(null)
      setIsConnected(false)
      setIsRegistered(false)
      setMaintenanceMode(false)
      setLobbyJoinStatus('idle')
      setLobbies([])
      setGlobalUsers([])
      exitLobby()
    }
  }, [identity, enterLobby, exitLobby])

  // Tick down the time a disconnected player has left
  const countdownUserId = gameState.disconnectCountdown?.userId
  useEffect(() => {
    if (!countdownUserId) return
    const interval = setInterval(() => setGameState(prev => prev.disconnectCountdown
      ? { ...prev, disconnectCountdown: { ...prev.disconnectCountdown, remaining: Math.max(0, prev.disconnectCountdown.remaining - 1) } }
      : prev), 1000)
    return () => clearInterval(interval)
  }, [countdownUserId])

  // Each lobby's messages load once we're in it
  useEffect(() => {
    if (socket && isRegistered && currentLobbyId) socket.emit('request-lobby-chat-history', { lobbyId: currentLobbyId })
  }, [socket, isRegistered, currentLobbyId])

  // Arriving on another page ends "leaving" and forgives a failed join
  useEffect(() => {
    setIsLeaving(false)
    setLobbyJoinStatus(prev => prev === 'failed' ? 'idle' : prev)
  }, [router.asPath])

  // Don't stay stuck if the server never answers
  useEffect(() => {
    if (lobbyJoinStatus !== 'pending') return
    const timer = setTimeout(() => setLobbyJoinStatus('idle'), ANSWER_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [lobbyJoinStatus])

  // --- Actions ---
  const canAct = !!socket && isConnected && isRegistered && !!user?.isLoggedIn

  const createLobby = useCallback(options => {
    if (!canAct || lobbyJoinStatus === 'pending') return
    setLobbyJoinStatus('pending')
    socket.emit('create-lobby', options)
  }, [socket, canAct, lobbyJoinStatus])

  const joinLobby = useCallback(lobbyId => {
    if (!canAct || isLeaving || lobbyJoinStatus === 'pending') return
    setLobbyJoinStatus('pending')
    socket.emit('join', { lobby: lobbyId, userId: user._id, username: user.username })
  }, [socket, canAct, isLeaving, lobbyJoinStatus, user])

  const leaveLobby = useCallback(() => {
    if (!lobbyIdRef.current) return
    setIsLeaving(true)
    if (canAct) socket.emit('leave', { lobby: lobbyIdRef.current, userId: user._id, username: user.username })
    exitLobby()
  }, [socket, canAct, user, exitLobby])

  // Go back to the lobby after the final scores
  const acknowledgeGameSummary = useCallback(() => {
    setGameState(prev => prev.phase === 'game-summary' ? initialGameState : prev)
  }, [])

  return (
    <MultiplayerContext.Provider value={{
      _socket: socket,
      isConnected,
      isRegistered,
      maintenanceMode,
      lobbies,
      currentLobbyId,
      lobbyClients,
      lobbyJoinStatus,
      isLeaving,
      chatMessages,
      globalUsers,
      globalUserCount: globalUsers.length,
      gameState,
      revealImage,
      createLobby,
      joinLobby,
      leaveLobby,
      acknowledgeGameSummary,
    }}>
      {children}
    </MultiplayerContext.Provider>
  )
}
