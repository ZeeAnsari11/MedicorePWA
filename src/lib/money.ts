/** A money amount exactly as given or worked out: no rounding, 3.5 stays 3.5 and 3 stays 3. Only floating-point noise is dropped (0.1 + 0.2 is 0.3). */
export function roundMoney(value: number): number {
  const exact = Number(value.toPrecision(15))
  return exact === 0 ? 0 : exact
}
/** A money amount with lakh-style separators and every decimal it has, never padded: "1,16,407", "1,261.255", "3.5", never "3.00". */
export function moneyAmount(value: number): string {
  return roundMoney(value).toLocaleString('en-IN', { maximumFractionDigits: 20 })
}
/** A unit price (TP, CP, DP): the same up-to-2-decimals text as any other amount. */
export const priceAmount = moneyAmount
/** A unit price exactly as given (a number): 3.5 stays 3.5, 3 stays 3. */
export const roundPrice = roundMoney
export const formatRs = (n: number) => `Rs. ${moneyAmount(n)}`
