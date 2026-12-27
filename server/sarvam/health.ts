import { SARVAM_PRODUCT_REGISTRY } from './registry.ts';
import type {
  SarvamConfigState,
  SarvamErrorCategory,
  SarvamProductHealth,
  SarvamProductId,
} from './types.ts';

interface VerificationState {
  lastVerifiedAt: string | null;
  lastErrorCategory: SarvamErrorCategory;
}

const verificationStore = new Map<SarvamProductId, VerificationState>();

export function recordVerificationSuccess(productId: SarvamProductId): void {
  verificationStore.set(productId, {
    lastVerifiedAt: new Date().toISOString(),
    lastErrorCategory: 'none',
  });
}

export function recordVerificationError(
  productId: SarvamProductId,
  category: SarvamErrorCategory
): void {
  const prev = verificationStore.get(productId);
  verificationStore.set(productId, {
    lastVerifiedAt: prev?.lastVerifiedAt ?? null,
    lastErrorCategory: category,
  });
}

export function resetHealthStoreForTests(): void {
  verificationStore.clear();
}

export function getMissingEnvVars(requirements: ReadonlyArray<string>): string[] {
  const missing: string[] = [];
  for (const name of requirements) {
    if (!process.env[name]?.trim()) {
      missing.push(name);
    }
  }
  return missing;
}

/**
 * Returns integration health across all 12 Sarvam products without issuing any upstream API calls.
 * Crucially: presence of SARVAM_API_KEY reports `configured_unverified` (NOT `verified`/`connected`)
 * until a real request succeeds and records a verification timestamp.
 */
export function getIntegrationHealthReport(): {
  checkedAt: string;
  products: SarvamProductHealth[];
  summary: {
    total: number;
    verified: number;
    configuredUnverified: number;
    setupRequired: number;
    errored: number;
  };
} {
  const products: SarvamProductHealth[] = SARVAM_PRODUCT_REGISTRY.map((entry) => {
    const missingEnvVars = getMissingEnvVars(entry.configRequirements);
    const configured = missingEnvVars.length === 0;
    const state = verificationStore.get(entry.id);
    const lastVerifiedAt = state?.lastVerifiedAt ?? null;
    const lastErrorCategory: SarvamErrorCategory = !configured
      ? 'not_configured'
      : (state?.lastErrorCategory ?? 'none');

    let configState: SarvamConfigState;
    if (!configured) {
      configState = 'setup_required';
    } else if (lastErrorCategory !== 'none') {
      configState = 'error';
    } else if (lastVerifiedAt) {
      configState = 'verified';
    } else {
      configState = 'configured_unverified';
    }

    return {
      id: entry.id,
      productName: entry.productName,
      capability: entry.capability,
      configState,
      configured,
      setupRequired: !configured,
      missingEnvVars,
      configRequirements: entry.configRequirements,
      lastVerifiedAt,
      lastErrorCategory,
      quotaTier: entry.quotaTier,
      apiEndpoint: entry.apiEndpoint,
      backendModule: entry.backendModule,
      frontendFeature: entry.frontendFeature,
      supportedLanguages: entry.supportedLanguages,
      verificationTest: entry.verificationTest,
      docsUrl: entry.docsUrl,
    };
  });

  return {
    checkedAt: new Date().toISOString(),
    products,
    summary: {
      total: products.length,
      verified: products.filter((p) => p.configState === 'verified').length,
      configuredUnverified: products.filter((p) => p.configState === 'configured_unverified').length,
      setupRequired: products.filter((p) => p.configState === 'setup_required').length,
      errored: products.filter((p) => p.configState === 'error').length,
    },
  };
}
