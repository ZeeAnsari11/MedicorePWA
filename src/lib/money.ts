/** A money amount as a whole number, rounded normally (.5 and up goes up, -23.75 becomes -24), with lakh-style separators: "1,16,407". */
export function wholeAmount(value: number): string {
  const rounded = Math.sign(value) * Math.round(Math.abs(value))
  return (rounded === 0 ? 0 : rounded).toLocaleString('en-IN', { maximumFractionDigits: 0 })
}
/** A unit price (TP, CP, DP) with up to 2 decimals and no padding: "3.5", "3", "1,261.25", never "3.00". */
export function priceAmount(value: number): string {
  return (Math.round(value * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })
}
/** A unit price rounded to at most 2 decimals (a number): 3.5 stays 3.5, 3 stays 3. */
export const roundPrice = (value: number): number => Math.round(value * 100) / 100
export const formatRs = (n: number) => `Rs. ${wholeAmount(n)}`
