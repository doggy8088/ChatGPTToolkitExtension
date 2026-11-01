import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { PropertySymbol } from 'happy-dom';

const REGISTRY_KEY = '__chatgpttoolkit_happyDomRegistered';

function patchHappyDomMutationObserver() {
  const nodeProto = (globalThis.Node as unknown as { prototype?: Record<symbol, unknown> })?.prototype;
  const observeSymbol = PropertySymbol.observeMutations;
  const originalObserve = nodeProto?.[observeSymbol];
  if (typeof originalObserve !== 'function') return;

  nodeProto![observeSymbol] = function (
    this: unknown,
    listener: { callback?: WeakRef< unknown >; _strongCallback?: unknown }
  ) {
    if (listener?.callback && !listener._strongCallback) {
      listener._strongCallback = listener.callback.deref();
    }
    return (originalObserve as (l: unknown) => unknown).call(this, listener);
  };
}

export function ensureHappyDom() {
  const registry = globalThis as Record<string, unknown>;
  if (registry[REGISTRY_KEY]) return;

  try {
    GlobalRegistrator.register();
  } catch (error) {
    if (error instanceof Error && error.message.includes('already been globally registered')) {
      patchHappyDomMutationObserver();
      registry[REGISTRY_KEY] = true;
      return;
    }
    throw error;
  }

  patchHappyDomMutationObserver();
  registry[REGISTRY_KEY] = true;
}
