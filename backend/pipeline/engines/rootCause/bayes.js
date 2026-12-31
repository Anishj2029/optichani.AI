// Bayes' theorem for causes that exclude each other:
//   P(cause | evidence)  is proportional to  P(cause) x P(evidence 1 | cause) x P(evidence 2 | cause) x ...
//
//   prior        { cause: probability }
//   likelihoods  a list of { cause: how likely this evidence is under that cause }
function combine(prior, likelihoods) {
  const products = Object.entries(prior).map(([cause, p]) => [cause, likelihoods.reduce((product, l) => product * l[cause], p)]);
  const total = products.reduce((sum, [, p]) => sum + p, 0);
  if (!(total > 0)) throw new Error("The evidence is impossible under every cause. Check the probability tables");
  return Object.fromEntries(products.map(([cause, p]) => [cause, p / total]));
}

// How many times likelier the evidence is under this cause than under the others together
function factorFor(cause, prior, likelihood) {
  let sum = 0;
  let weights = 0;
  for (const [other, p] of Object.entries(prior)) {
    if (other === cause) continue;
    sum += p * likelihood[other];
    weights += p;
  }
  return likelihood[cause] / (sum / weights);
}

module.exports = { combine, factorFor };
