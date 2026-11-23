import type { RequestOptions } from "./types.js"
import {
  SelectedInviteService, normalizeEventInviteCreationRequest,
  type EventInviteCreationPlan, type EventInviteCreationRequest, type EventInviteCreationResult,
  type EventInviteServiceOptions,
} from "./selected-invite-service.js"

export {
  eventInviteCapabilityByteBound, normalizeEventInviteCreationRequest,
  type EventInviteCreationPlan, type EventInviteCreationRequest, type EventInviteCreationResult,
  type EventInviteServiceClient, type EventInviteServiceOptions, type NormalizedEventInviteCreationRequest,
} from "./selected-invite-service.js"

export class EventInviteService {
  readonly #selected: SelectedInviteService

  constructor(options: EventInviteServiceOptions) {
    this.#selected = new SelectedInviteService(options)
  }

  async plan(applicationId: string, botId: string, value: EventInviteCreationRequest, options: RequestOptions = {}): Promise<EventInviteCreationPlan> {
    normalizeEventInviteCreationRequest(value)
    return this.#selected.plan(applicationId, botId, value, options)
  }

  execute(applicationId: string, botId: string, value: EventInviteCreationRequest, digest: string, options: RequestOptions = {}): Promise<EventInviteCreationResult> {
    normalizeEventInviteCreationRequest(value)
    return this.#selected.execute(applicationId, botId, value, digest, options)
  }
}
