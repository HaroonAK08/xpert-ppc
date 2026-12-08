import type { CrmIntegration, IntegrationHealth, IntegrationProvider } from '../../contracts';
import { logger } from '../../infra/logger';

/**
 * Where adapters register themselves.
 *
 * This is the whole extension point: adding HubSpot means writing a class that
 * satisfies `CrmIntegration` and calling `registerIntegration()`. No file in
 * `modules/lead`, `modules/automation` or `modules/sequence` changes, which is
 * what "future integrations without touching the core" has to mean to be true.
 */
const adapters = new Map<IntegrationProvider, CrmIntegration>();

export function registerIntegration(adapter: CrmIntegration): void {
  if (adapters.has(adapter.provider)) {
    logger.warn({ provider: adapter.provider }, 'integration adapter replaced');
  }
  adapters.set(adapter.provider, adapter);
}

export function getIntegration(provider: IntegrationProvider): CrmIntegration | undefined {
  return adapters.get(provider);
}

export function listIntegrations(): CrmIntegration[] {
  return [...adapters.values()];
}

/** Test seam. Never called in production. */
export function clearIntegrations(): void {
  adapters.clear();
}

export type IntegrationStatus = {
  provider: IntegrationProvider;
  configured: boolean;
  state: IntegrationHealth;
  detail?: string;
  checkedAt: Date;
};

/**
 * Health for every registered adapter. An adapter that throws is reported as
 * `failing` rather than taking the endpoint down with it — a broken integration
 * must not make the engine look broken.
 */
export async function integrationHealth(): Promise<IntegrationStatus[]> {
  return Promise.all(
    listIntegrations().map(async (adapter): Promise<IntegrationStatus> => {
      const configured = adapter.isConfigured();
      if (!configured) {
        return { provider: adapter.provider, configured: false, state: 'unconfigured', checkedAt: new Date() };
      }
      try {
        const result = await adapter.health();
        const status: IntegrationStatus = {
          provider: adapter.provider,
          configured: true,
          state: result.state,
          checkedAt: result.checkedAt,
        };
        if (result.detail !== undefined) status.detail = result.detail;
        return status;
      } catch (error) {
        logger.error({ err: error, provider: adapter.provider }, 'integration health check threw');
        return {
          provider: adapter.provider,
          configured: true,
          state: 'failing',
          detail: 'health check threw',
          checkedAt: new Date(),
        };
      }
    }),
  );
}
