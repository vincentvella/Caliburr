/** Fewest decimals that give every micro-step between two dial numbers its own label. */
export const microStepDecimals = (stepsPerUnit: number) =>
  Math.ceil(Math.log10(Math.max(1, stepsPerUnit)));
