export { QUERY_LIMITS, QueryError, explainQuery, parseQuery, type CmpOp, type Field, type ParsedQuery, type PropValue, type QueryErrorCode, type QueryNode, type Unit } from './parse.js';
export { SORT_ORDERS, foldCase, runQuery, type QueryDoc, type QueryHit, type QueryOptions, type QueryResult, type Snippet, type SortOrder } from './evaluate.js';
export { boundedDistance, fuzzyScore, fuzzySearch, typosFor, words, type FuzzyDoc, type FuzzyHit } from './fuzzy.js';
export * from './bases/index.js';
