import { createAIHandler } from "./ai-handler.js";
Deno.serve(createAIHandler({ env: (key: string) => Deno.env.get(key) }));
