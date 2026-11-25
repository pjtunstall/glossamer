/** True when `adding` new rows still fit in `cap`. Zero new rows always fit. */
export function admitsRows(existing: number, adding: number, cap: number): boolean {
  return adding <= 0 || existing + adding <= cap;
}
