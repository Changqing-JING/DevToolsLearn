import fs from "fs";
import path from "path";

const wasmPath = path.join(
  path.dirname(new URL(import.meta.url).pathname),
  "demo.wasm",
);
const wasmBuffer = fs.readFileSync(wasmPath);

WebAssembly.instantiate(wasmBuffer)
  .then((result) => {
    const { foo } = result.instance.exports;
    const output = foo();
    console.log("Result from foo:", output);
  })
  .catch((err) => {
    console.error("Error loading wasm:", err);
  });
