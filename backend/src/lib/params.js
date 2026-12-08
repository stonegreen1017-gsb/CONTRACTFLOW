import { ApiError } from '../middleware/error.js';

// Route params arrive as strings. Anything that isn't a positive integer can
// never match a row, so it is treated as "not found" rather than being passed
// to Postgres (which would throw 22P02 and surface as a 500).
export function parseId(value, label = 'Record') {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new ApiError(404, `${label} not found`);
  return id;
}
