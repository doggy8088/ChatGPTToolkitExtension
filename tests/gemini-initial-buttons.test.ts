import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { initGemini } from '../src/content/sites/gemini';
import type { ContentContext } from '../src/content/context';
import { ensureHappyDom } from './utils/happyDom';

ensureHappyDom();

const originalLocation = globalThis.location;

function createContentContext(): ContentContext {
  return {
    debug: false,
    state: {
      prompt: '',
      autoSubmit: false,
      pasteImage: false,
      tool: '',
      pastingImage: false,
    },
    refreshParamsFromHash: () => null,
    clearHash: () => {},
    fillContentEditableWithParagraphs: () => {},
    fillTextareaAndDispatchInput: () => {},
    startRetryInterval: () => 0,
    delay: async () => {},
    fetchClipboardImageAndSimulatePaste: async () => false,
  };
}

function createPromptFillContext(options?: {
  prompt?: string;
  autoSubmit?: boolean;
  pasteImage?: boolean;
  tool?: string;
  onClearHash?: () => void;
}): ContentContext {
  const state = {
    prompt: '',
    autoSubmit: false,
    pasteImage: false,
    tool: '',
    pastingImage: false,
  };

  return {
    debug: false,
    state,
    refreshParamsFromHash: () => {
      state.prompt = options?.prompt || '';
      state.autoSubmit = options?.autoSubmit === true;
      state.pasteImage = options?.pasteImage === true;
      state.tool = options?.tool || '';
      return state;
    },
    clearHash: () => {
      options?.onClearHash?.();
    },
    fillContentEditableWithParagraphs: (target, text) => {
      if (!target) return;
      const lines = (text || '').split('\n');
      target.innerHTML = '';
      lines.forEach((line) => {
        const paragraph = document.createElement('p');
        paragraph.textContent = line;
        target.appendChild(paragraph);
      });
    },
    fillTextareaAndDispatchInput: () => {},
    startRetryInterval: ({ retries = 10, tick }) => {
      void (async () => {
        for (let attempt = 0; attempt < retries; attempt++) {
          if (await tick()) break;
        }
      })();

      return 0;
    },
    delay: async () => {},
    fetchClipboardImageAndSimulatePaste: async () => false,
  };
}

function installChromeStub(customPrompts?: unknown[]) {
  const previousChrome = (globalThis as { chrome?: unknown }).chrome;
  (globalThis as { chrome?: unknown }).chrome = {
    i18n: {
      getUILanguage: () => 'zh-TW',
    },
    storage: {
      local: {
        get: (_keys: string[], callback: (items: Record<string, unknown>) => void) => {
          callback({
            'chatgpttoolkit.customPrompts': customPrompts || [
              {
                enabled: true,
                initial: true,
                title: '快速摘要',
                prompt: '請先幫我整理重點',
              },
            ],
          });
        },
        set: (_items: Record<string, unknown>, callback?: () => void) => {
          callback?.();
        },
      },
      onChanged: {
        addListener: () => {},
      },
    },
  };

  return () => {
    (globalThis as { chrome?: unknown }).chrome = previousChrome;
  };
}

function installClipboardStub(readText: () => string) {
  const navigatorRef = globalThis.navigator as Navigator & { clipboard?: unknown };
  const previousDescriptor = Object.getOwnPropertyDescriptor(navigatorRef, 'clipboard');

  Object.defineProperty(navigatorRef, 'clipboard', {
    configurable: true,
    value: {
      readText: () => Promise.resolve(readText()),
    },
  });

  return () => {
    if (previousDescriptor) {
      Object.defineProperty(navigatorRef, 'clipboard', previousDescriptor);
    } else {
      delete navigatorRef.clipboard;
    }
  };
}

function withPatchedTimers<T>(run: () => T) {
  const originalSetTimeout = globalThis.setTimeout;
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  const win = globalThis.window as Window & typeof globalThis;
  const originalWindowSetTimeout = win?.setTimeout;
  const originalWindowClearTimeout = win?.clearTimeout;

  const syncSetTimeout = ((handler: TimerHandler, _timeout?: number, ...args: unknown[]) => {
    if (typeof handler === 'function') {
      handler(...args);
    }
    return 0 as unknown as number;
  }) as typeof setTimeout;

  globalThis.setTimeout = syncSetTimeout;
  if (win) {
    win.setTimeout = syncSetTimeout;
    win.clearTimeout = (() => {}) as typeof clearTimeout;
  }

  globalThis.setInterval = (() => 0) as any;
  globalThis.clearInterval = (() => {}) as typeof clearInterval;

  try {
    return run();
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
    if (win) {
      win.setTimeout = originalWindowSetTimeout;
      win.clearTimeout = originalWindowClearTimeout;
    }
  }
}

function loadDom(bodyHtml: string) {
  document.documentElement.innerHTML = `<head></head><body>${bodyHtml}</body>`;
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: {
      hostname: 'gemini.google.com',
      hash: '',
      search: '',
      pathname: '/app',
    },
  });
}

async function flushAsyncWork() {
  for (let round = 0; round < 2; round += 1) {
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

describe('gemini initial buttons', () => {
  beforeEach(() => {
    document.documentElement.innerHTML = '<head></head><body></body>';
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: {
        hostname: 'gemini.google.com',
        hash: '',
        search: '',
        pathname: '/app',
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  test('injects initial buttons above composer on modular zero state layout', async () => {
    loadDom(`
      <modular-zero-state>
        <div class="bottom-section-container">
          <div class="zero-state-block-container">
            <intent-chips-block></intent-chips-block>
          </div>
        </div>
      </modular-zero-state>
      <input-container>
        <rich-textarea>
          <div class="ql-editor"></div>
        </rich-textarea>
      </input-container>
    `);

    const restoreChrome = installChromeStub();

    try {
      withPatchedTimers(() => {
        initGemini(createContentContext());
      });

      await flushAsyncWork();

      const bar = document.getElementById('custom-gemini-initial-buttons');
      expect(bar).not.toBeNull();
      expect(bar?.children.length).toBeGreaterThanOrEqual(1);
      expect(bar?.textContent).toContain('快速摘要');
      expect(bar?.nextElementSibling?.tagName.toLowerCase()).toBe('input-container');
      expect((bar as HTMLDivElement).style.position).toBe('relative');
    } finally {
      restoreChrome();
    }
  });

  test('injects initial buttons above composer on gem vm zero state layout', async () => {
    loadDom(`
      <div class="zero-state-container bot-info-card-container">
        <bot-info-card></bot-info-card>
        <bot-experiment-disclaimer></bot-experiment-disclaimer>
      </div>
      <input-container>
        <rich-textarea>
          <div class="ql-editor"></div>
        </rich-textarea>
      </input-container>
    `);

    const restoreChrome = installChromeStub();

    try {
      withPatchedTimers(() => {
        initGemini(createContentContext());
      });

      await flushAsyncWork();

      const bar = document.getElementById('custom-gemini-initial-buttons');
      expect(bar).not.toBeNull();
      expect(bar?.nextElementSibling?.tagName.toLowerCase()).toBe('input-container');
      expect((bar as HTMLDivElement).style.position).toBe('relative');
    } finally {
      restoreChrome();
    }
  });

  test('injects initial buttons above composer when zero state layout is missing', async () => {
    loadDom(`
      <chat-window>
        <form class="composer-form">
          <input-container>
            <rich-textarea>
              <div class="ql-editor" contenteditable="true" role="textbox"></div>
            </rich-textarea>
          </input-container>
        </form>
      </chat-window>
    `);

    const restoreChrome = installChromeStub();

    try {
      withPatchedTimers(() => {
        initGemini(createContentContext());
      });

      await flushAsyncWork();

      const composer = document.querySelector<HTMLElement>('form.composer-form');
      const bar = document.getElementById('custom-gemini-initial-buttons');
      expect(composer).not.toBeNull();
      expect(bar).not.toBeNull();
      expect(bar?.nextElementSibling?.tagName.toLowerCase()).toBe('input-container');
      expect(bar?.children.length).toBeGreaterThanOrEqual(1);
    } finally {
      restoreChrome();
    }
  });

  test('injects initial buttons after Gemini primary heading block', async () => {
    loadDom(`
      <div class="zero-state-block-container">
        <assistant-messages-primary>
          <div class="assistant-messages-primary-container">
            <h1><span class="message-text">保哥，該你囉！</span></h1>
          </div>
        </assistant-messages-primary>
      </div>
      <input-container>
        <fieldset class="input-area-container">
          <input-area-v2>
            <div class="input-area">
              <rich-textarea>
                <div class="ql-editor" contenteditable="true" role="textbox"></div>
              </rich-textarea>
            </div>
          </input-area-v2>
        </fieldset>
      </input-container>
    `);

    const restoreChrome = installChromeStub();

    try {
      withPatchedTimers(() => {
        initGemini(createContentContext());
      });

      await flushAsyncWork();

      const primary = document.querySelector<HTMLElement>('assistant-messages-primary');
      const bar = document.getElementById('custom-gemini-initial-buttons');
      expect(primary).not.toBeNull();
      expect(bar).not.toBeNull();
      expect(bar?.parentElement?.classList.contains('zero-state-block-container')).toBe(true);
      expect(primary?.nextElementSibling).toBe(bar);
      expect((bar as HTMLDivElement).style.position).toBe('relative');
      expect((bar?.querySelector('button') as HTMLButtonElement).style.pointerEvents).toBe('auto');
    } finally {
      restoreChrome();
    }
  });

  test('initial button click fills prompt and remains keyboard focusable', async () => {
    loadDom(`
      <div class="zero-state-block-container">
        <assistant-messages-primary>
          <div class="assistant-messages-primary-container">
            <h1><span class="message-text">保哥，該你囉！</span></h1>
          </div>
        </assistant-messages-primary>
      </div>
      <input-container>
        <fieldset class="input-area-container">
          <input-area-v2>
            <div class="input-area">
              <rich-textarea>
                <div class="ql-editor" contenteditable="true" role="textbox"></div>
              </rich-textarea>
            </div>
          </input-area-v2>
        </fieldset>
      </input-container>
    `);

    const restoreChrome = installChromeStub();

    try {
      withPatchedTimers(() => {
        initGemini(createPromptFillContext());
      });

      await flushAsyncWork();

      const button = document.querySelector<HTMLButtonElement>('#custom-gemini-initial-buttons button');
      const editor = document.querySelector<HTMLElement>('input-container rich-textarea .ql-editor');
      expect(button).not.toBeNull();
      expect(editor).not.toBeNull();
      expect(button?.tabIndex).toBe(0);

      button?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      await flushAsyncWork();

      expect(editor?.textContent).toContain('請先幫我整理重點');
    } finally {
      restoreChrome();
    }
  });

  test('auto paste button preserves soft line breaks from existing editor content', async () => {
    loadDom(`
      <div class="zero-state-block-container">
        <assistant-messages-primary>
          <div class="assistant-messages-primary-container">
            <h1><span class="message-text">保哥，該你囉！</span></h1>
          </div>
        </assistant-messages-primary>
      </div>
      <input-container>
        <fieldset class="input-area-container">
          <input-area-v2>
            <div class="input-area">
              <rich-textarea>
                <div class="ql-editor" contenteditable="true" role="textbox">
                  <p>第一行<br>第二行</p>
                </div>
              </rich-textarea>
            </div>
          </input-area-v2>
        </fieldset>
      </input-container>
    `);

    let clipboardReads = 0;
    const restoreClipboard = installClipboardStub(() => {
      clipboardReads += 1;
      return '剪貼簿內容';
    });
    const restoreChrome = installChromeStub([
      {
        enabled: true,
        initial: true,
        title: '快速摘要',
        prompt: '請摘要：{{args}}',
        autoPaste: true,
      },
    ]);

    try {
      withPatchedTimers(() => {
        initGemini(createPromptFillContext());
      });

      await flushAsyncWork();

      const button = document.querySelector<HTMLButtonElement>('#custom-gemini-initial-buttons button');
      expect(button).not.toBeNull();

      button?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      await flushAsyncWork();

      const editor = document.querySelector<HTMLElement>('input-container rich-textarea .ql-editor');
      const paragraphs = Array.from(editor?.querySelectorAll('p') || []).map(
        (paragraph) => paragraph.textContent || ''
      );
      expect(clipboardReads).toBe(0);
      expect(paragraphs).toEqual(['請摘要：第一行', '第二行']);
    } finally {
      restoreChrome();
      restoreClipboard();
    }
  });

  test('does not replace initial button nodes on unrelated DOM mutation', async () => {
    loadDom(`
      <div class="zero-state-block-container">
        <assistant-messages-primary>
          <div class="assistant-messages-primary-container">
            <h1><span class="message-text">保哥，該你囉！</span></h1>
          </div>
        </assistant-messages-primary>
      </div>
      <input-container>
        <fieldset class="input-area-container">
          <input-area-v2>
            <div class="input-area">
              <rich-textarea>
                <div class="ql-editor" contenteditable="true" role="textbox"></div>
              </rich-textarea>
            </div>
          </input-area-v2>
        </fieldset>
      </input-container>
    `);

    const restoreChrome = installChromeStub();

    try {
      withPatchedTimers(() => {
        initGemini(createPromptFillContext());
      });

      await flushAsyncWork();

      const firstButton = document.querySelector<HTMLButtonElement>('#custom-gemini-initial-buttons button');
      expect(firstButton).not.toBeNull();

      document.body.appendChild(document.createElement('div'));
      await flushAsyncWork();

      const nextButton = document.querySelector<HTMLButtonElement>('#custom-gemini-initial-buttons button');
      expect(nextButton).toBe(firstButton);
    } finally {
      restoreChrome();
    }
  });

  test('does not mutate initial button bar on unrelated DOM mutation', async () => {
    loadDom(`
      <div class="zero-state-block-container">
        <assistant-messages-primary>
          <div class="assistant-messages-primary-container">
            <h1><span class="message-text">保哥，該你囉！</span></h1>
          </div>
        </assistant-messages-primary>
      </div>
      <input-container>
        <fieldset class="input-area-container">
          <input-area-v2>
            <div class="input-area">
              <rich-textarea>
                <div class="ql-editor" contenteditable="true" role="textbox"></div>
              </rich-textarea>
            </div>
          </input-area-v2>
        </fieldset>
      </input-container>
    `);

    const restoreChrome = installChromeStub();

    try {
      withPatchedTimers(() => {
        initGemini(createPromptFillContext());
      });

      await flushAsyncWork();

      const bar = document.getElementById('custom-gemini-initial-buttons');
      expect(bar).not.toBeNull();

      const records: MutationRecord[] = [];
      const observer = new MutationObserver((items) => records.push(...items));
      observer.observe(bar as HTMLElement, {
        childList: true,
        attributes: true,
        subtree: true,
      });

      document.body.appendChild(document.createElement('div'));
      await flushAsyncWork();
      observer.disconnect();

      expect(records.length).toBe(0);
    } finally {
      restoreChrome();
    }
  });

  test('fills prompt on gem path ql-editor and clears hash when auto submit is disabled', async () => {
    loadDom(`
      <input-container>
        <rich-textarea>
          <div class="ql-editor" contenteditable="true" role="textbox"></div>
        </rich-textarea>
      </input-container>
    `);

    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: {
        hostname: 'gemini.google.com',
        hash: '#autoSubmit=false&pasteImage=false&prompt=%E4%BD%A0%E5%A5%BD',
        search: '',
        pathname: '/gem/aa913d33c700',
      },
    });

    let clearHashCalls = 0;
    const restoreChrome = installChromeStub();

    try {
      initGemini(
        createPromptFillContext({
          prompt: '你好',
          onClearHash: () => {
            clearHashCalls += 1;
          },
        })
      );

      await flushAsyncWork();

      const editor = document.querySelector<HTMLElement>('input-container rich-textarea .ql-editor');
      expect(editor).not.toBeNull();
      expect(editor?.textContent).toBe('你好');
      expect(clearHashCalls).toBe(1);
    } finally {
      restoreChrome();
    }
  });

  test('auto submits with aria-label send button when send-button class is absent', async () => {
    loadDom(`
      <chat-window>
        <input-container>
          <rich-textarea>
            <div class="ql-editor" contenteditable="true" role="textbox"></div>
          </rich-textarea>
        </input-container>
        <button type="button" aria-label="Send message">
          <mat-icon>send</mat-icon>
        </button>
      </chat-window>
    `);

    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: {
        hostname: 'gemini.google.com',
        hash: '#autoSubmit=true&prompt=What%20is%20SwiftPM?',
        search: '',
        pathname: '/app',
      },
    });

    let clearHashCalls = 0;
    let clickCalls = 0;
    const restoreChrome = installChromeStub();
    const sendButton = document.querySelector<HTMLButtonElement>('button[aria-label="Send message"]');
    sendButton?.addEventListener('click', () => {
      clickCalls += 1;
    });

    try {
      withPatchedTimers(() => {
        initGemini(
          createPromptFillContext({
            prompt: 'What is SwiftPM?',
            autoSubmit: true,
            onClearHash: () => {
              clearHashCalls += 1;
            },
          })
        );
      });

      await flushAsyncWork();

      const editor = document.querySelector<HTMLElement>('input-container rich-textarea .ql-editor');
      expect(editor?.textContent).toBe('What is SwiftPM?');
      expect(clickCalls).toBe(1);
      expect(clearHashCalls).toBe(1);
    } finally {
      restoreChrome();
    }
  });

  test('does not show follow-up buttons after submitting prompt before response text arrives', async () => {
    loadDom(`
      <chat-window>
        <div class="conversation-container">
          <user-query>gemini 3.8 flash tts 是否有一次可以生成的語音文字數的上限？</user-query>
          <model-response>
            <response-container>
              <div class="presented-response-container">
                <div class="avatar-gutter">
                  <bard-avatar>
                    <lottie-animation></lottie-animation>
                  </bard-avatar>
                </div>
                <div class="response-container-content">
                  <thinking-process>
                    <div class="markdown">正在思考中...</div>
                  </thinking-process>
                  <message-content class="model-response-text">
                    <div class="markdown"></div>
                  </message-content>
                </div>
              </div>
            </response-container>
          </model-response>
        </div>
        <input-container>
          <rich-textarea>
            <div class="ql-editor" contenteditable="true" role="textbox"></div>
          </rich-textarea>
        </input-container>
      </chat-window>
    `);

    const restoreChrome = installChromeStub([
      {
        enabled: true,
        initial: false,
        title: '繼續',
        prompt: '請接續說明',
      },
    ]);

    try {
      withPatchedTimers(() => {
        initGemini(createContentContext());
      });
      await flushAsyncWork();

      expect(Boolean(document.getElementById('custom-gemini-followup-buttons'))).toBe(false);

      const markdown = document.querySelector<HTMLElement>(
        'model-response message-content .markdown'
      );
      withPatchedTimers(() => {
        if (markdown) {
          markdown.innerHTML = '<p>單次請求上限取決於模型的輸入與輸出 token 限制。</p>';
        }
      });
      await flushAsyncWork();

      const followUpBar = document.getElementById('custom-gemini-followup-buttons');
      expect(Boolean(followUpBar)).toBe(true);
      expect(followUpBar?.textContent).toContain('繼續');
    } finally {
      restoreChrome();
    }
  });

  test('hides follow-up buttons while stop button is active and shows them when generation finishes', async () => {
    loadDom(`
      <chat-window>
        <div class="conversation-container">
          <user-query>測試問題</user-query>
          <model-response>
            <response-container>
              <message-content class="model-response-text">
                <div class="markdown"><p>串流中的部分回覆...</p></div>
              </message-content>
            </response-container>
          </model-response>
        </div>
        <input-container>
          <rich-textarea>
            <div class="ql-editor" contenteditable="true" role="textbox"></div>
          </rich-textarea>
          <button type="button" class="send-button stop">
            <div class="send-button-icon">
              <mat-icon fonticon="send">send</mat-icon>
            </div>
            <div class="blue-circle stop-icon"></div>
          </button>
        </input-container>
      </chat-window>
    `);

    const restoreChrome = installChromeStub([
      {
        enabled: true,
        initial: false,
        title: '總結',
        prompt: '請總結上述內容',
      },
    ]);

    try {
      withPatchedTimers(() => {
        initGemini(createContentContext());
      });
      await flushAsyncWork();

      expect(Boolean(document.getElementById('custom-gemini-followup-buttons'))).toBe(false);

      const sendButton = document.querySelector<HTMLButtonElement>('button.send-button');
      withPatchedTimers(() => {
        sendButton?.classList.remove('stop');
        sendButton?.querySelector('.stop-icon')?.remove();
      });
      await flushAsyncWork();

      const followUpBar = document.getElementById('custom-gemini-followup-buttons');
      expect(Boolean(followUpBar)).toBe(true);
      expect(followUpBar?.textContent).toContain('總結');
    } finally {
      restoreChrome();
    }
  });

  test('removes previous turn follow-up buttons when a new user query is submitted', async () => {
    loadDom(`
      <chat-window>
        <div class="conversation-container">
          <user-query>第一題</user-query>
          <model-response>
            <response-container>
              <message-content class="model-response-text">
                <div class="markdown"><p>第一題的完整回答</p></div>
              </message-content>
            </response-container>
          </model-response>
        </div>
        <input-container>
          <rich-textarea>
            <div class="ql-editor" contenteditable="true" role="textbox"></div>
          </rich-textarea>
        </input-container>
      </chat-window>
    `);

    const restoreChrome = installChromeStub([
      {
        enabled: true,
        initial: false,
        title: '反思',
        prompt: '請反思上述回答',
      },
    ]);

    try {
      withPatchedTimers(() => {
        initGemini(createContentContext());
      });
      await flushAsyncWork();

      expect(Boolean(document.getElementById('custom-gemini-followup-buttons'))).toBe(true);

      const chatWindow = document.querySelector<HTMLElement>('chat-window');
      const inputContainer = document.querySelector<HTMLElement>('input-container');
      const nextTurn = document.createElement('div');
      nextTurn.className = 'conversation-container';
      nextTurn.innerHTML = '<user-query>第二題</user-query>';

      withPatchedTimers(() => {
        chatWindow?.insertBefore(nextTurn, inputContainer);
      });
      await flushAsyncWork();

      expect(Boolean(document.getElementById('custom-gemini-followup-buttons'))).toBe(false);
    } finally {
      restoreChrome();
    }
  });
});
