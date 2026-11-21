import type { AiMateModel } from './types'

export const AI_MATE_PROVIDER_NAME = 'AI-Mate 网关'
export const AI_MATE_SERVER_URL = 'http://localhost:8080'

/** Keep a valid selection, then prefer a free model, otherwise use the first available model. */
export function selectGatewayModel(models: AiMateModel[], currentModelName?: string): AiMateModel | undefined {
  const available = models.filter((model) => model.status === 0)
  return available.find((model) => model.modelName === currentModelName)
    || available.find((model) => model.freeFlag === 1)
    || available[0]
}
