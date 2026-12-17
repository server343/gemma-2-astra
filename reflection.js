// Punto de entrada del motor de reflexión de Gemma 3.0 Astra (la implementación está en reflection/).
export { withReflection } from './reflection/engine.js';
export { analyzeRequest, briefFor } from './reflection/analyze.js';
export { runChecks, candidateScore } from './reflection/checks.js';
export { parseReview, reviewPrompt, improvementPrompt } from './reflection/prompts.js';
