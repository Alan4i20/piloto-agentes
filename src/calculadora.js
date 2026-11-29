export const somar = (a, b) => a + b;
export const subtrair = (a, b) => a - b;
export const multiplicar = (a, b) => a * b;
export const potencia = (a, b) => a ** b;
export const media = (lista) => {
  if (lista.length === 0) throw new Error('lista vazia');
  return lista.reduce((soma, n) => soma + n, 0) / lista.length;
};
