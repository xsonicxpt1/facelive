// Escreve blocos pela ordem em que foram entregues. A conversão de cada Blob
// para ArrayBuffer é assíncrona e pode terminar fora de ordem; a fila evita
// que um bloco passe à frente do anterior.
export function createOrderedBlobWriter(
  write: (chunk: Uint8Array) => void | Promise<void>,
): {
  push: (blob: Blob) => void;
  wait: () => Promise<void>;
} {
  let chain: Promise<void> = Promise.resolve();

  const push = (blob: Blob) => {
    if (!blob || blob.size === 0) return;
          chain = chain
      .then(async () => {
        let data: ArrayBuffer;
        try {
          data = await blob.arrayBuffer();
        } catch {
          return;
        }
        await write(new Uint8Array(data));
      })
      .catch(() => {
        // Um bloco inválido não trava os seguintes.
      });
  };

  const wait = async () => {
    await chain;
  };

  return { push, wait };
}
