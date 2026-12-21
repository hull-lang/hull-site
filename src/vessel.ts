import { createTableBuffers } from "@hull-lang/sdk";
import { createProgramStreaming, HULL_LAYOUT } from "./vessel.hull?wasm";

export async function createVessel(device: GPUDevice, signal: AbortSignal) {
  const prog = await createProgramStreaming(undefined, {
    fetch: (input, init) => fetch(input, { ...init, signal }),
  });
  try {
    signal.throwIfAborted();
    prog.actions.loft(10, 11.8);
    const rig = createTableBuffers(device, HULL_LAYOUT, ["Rig"]);
    signal.addEventListener("abort", rig.destroy, { once: true });
    rig.uploadAll(prog);
    return rig.buffers.Rig;
  } finally {
    prog.dispose();
  }
}
