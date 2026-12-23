import { generate } from "./generate.js";
self.onmessage = async ({ data }) => {
  try {
    const result = await generate({ ...data, ai: false }, { enabled: false });
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
