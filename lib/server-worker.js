import { workerData, parentPort } from "node:worker_threads";
import { generate } from "./generate.js";
import { InputError } from "./input.js";

try {
  const result = await generate(workerData.request, workerData.config);
  parentPort.postMessage({ result });
} catch (error) {
  parentPort.postMessage({
    error:
      error instanceof InputError ? error.message : "Unable to generate files.",
  });
}
