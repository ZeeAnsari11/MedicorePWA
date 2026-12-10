/** A money amount rounded to at most 2 decimals (a number, never -0): 3.5 stays 3.5 and 3 stays 3. */
export function roundMoney(value: number): number {
  const rounded = Math.sign(value) * (Math.round(Math.abs(value) * 100) / 100)
  return rounded === 0 ? 0 : rounded
}
/** A money amount with thousands separators and always two decimals (425.70, 425.00): "116,407", "1,261.25", "3.50", "3.00". */
export function moneyAmount(value: number): string {
  const rounded = roundMoney(value)
  return rounded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}
/** A unit price (TP, CP, DP): the same up-to-2-decimals text as any other amount. */
export const priceAmount = moneyAmount
/** A unit price rounded to at most 2 decimals (a number): 3.5 stays 3.5, 3 stays 3. */
export const roundPrice = roundMoney
export const formatRs = (n: number) => `Rs. ${moneyAmount(n)}`
/** An invoice or bill total, a previous or accumulative balance, a payment or a receipt: a whole number with no decimal point ("1,012"). */
export function wholeAmount(value: number): string {
  const rounded = Math.sign(value) * Math.round(Math.abs(value))
  return (rounded === 0 ? 0 : rounded).toLocaleString('en-US', { maximumFractionDigits: 0 })
}
