/** A money amount as a whole number, rounded normally (.5 and up goes up, -23.75 becomes -24), with lakh-style separators: "1,16,407". */
export function wholeAmount(value: number): string {
  const rounded = Math.sign(value) * Math.round(Math.abs(value))
  return (rounded === 0 ? 0 : rounded).toLocaleString('en-IN', { maximumFractionDigits: 0 })
}
export const formatRs = (n: number) => `Rs. ${wholeAmount(n)}`
