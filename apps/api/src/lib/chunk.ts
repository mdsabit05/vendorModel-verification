/** D1 allows at most 100 bound parameters per statement, so big inserts are split into small statements. */
export const chunk = <T>(xs: T[], size: number): T[][] => { const out: T[][] = []; for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size)); return out; };
