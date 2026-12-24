import { cleanMDB } from "./misc"
import { parseSafeQuery } from "./safeQuery"

export const createMetadata = (page, perPage) => ({
  $facet: {
    metadata: [{ $count: 'total' }],
    data: [{ $skip: (page - 1) * perPage }, { $limit: perPage }]
  }
})

export const paginationAggregation = async ({ db, collection, query, buildCriteria }) => {
  const { criteria, page, perPage, sort, project } = parseSafeQuery(query)
  const match = buildCriteria ? buildCustomCriteria(criteria, buildCriteria) : criteria

  const [result] = await db
    .collection(collection)
    .aggregate([
      { $match: match },
      ...(project ? [{ $project: project }] : []),
      ...(sort ? [{ $sort: sort }] : []),
      createMetadata(page, perPage)
    ], { maxTimeMS: 20000, allowDiskUse: true })
    .toArray()

  return {
    data: result?.data.map(r => cleanMDB(r)),
    total: result?.metadata?.[0]?.total || 0
  }
}

export const buildCustomCriteria = (filter, conditions)  => {
  const criteria = { $and: [] }

  for (const key in conditions) {
    if (![undefined, null].includes(filter[key])) {
      criteria.$and.push(conditions[key](filter[key]))
      delete filter[key]
    }
  }

  if (criteria.$and.length === 0) delete criteria.$and
  return { ...criteria, ...filter }
}
