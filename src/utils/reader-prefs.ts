type ThemeId = 'light' | 'sepia' | 'green' | 'dark';
type FontId = 'serif' | 'kai' | 'sans';

interface ReaderPrefs {
  theme: ThemeId;
  fontSize: number;
  fontFamily: FontId;
  lineHeight: number;
}

const STORAGE_KEY = 'zhibei-reader-prefs';
const MIN_FONT_SIZE = 14;
const MAX_FONT_SIZE = 28;
const DEFAULT_PREFS: ReaderPrefs = {
  theme: 'light',
  fontSize: 18,
  fontFamily: 'serif',
  lineHeight: 1.9,
};

const FONT_CSS_MAP: Record<FontId, string> = {
  serif: 'var(--font-serif)',
  kai: 'var(--font-kai)',
  sans: 'var(--font-sans)',
};

function isThemeId(value: unknown): value is ThemeId {
  return value === 'light' || value === 'sepia' || value === 'green' || value === 'dark';
}

function isFontId(value: unknown): value is FontId {
  return value === 'serif' || value === 'kai' || value === 'sans';
}

function loadPrefs(): ReaderPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
    return {
      theme: isThemeId(parsed.theme) ? parsed.theme : DEFAULT_PREFS.theme,
      fontSize:
        typeof parsed.fontSize === 'number' &&
        parsed.fontSize >= MIN_FONT_SIZE &&
        parsed.fontSize <= MAX_FONT_SIZE
          ? parsed.fontSize
          : DEFAULT_PREFS.fontSize,
      fontFamily: isFontId(parsed.fontFamily) ? parsed.fontFamily : DEFAULT_PREFS.fontFamily,
      lineHeight:
        typeof parsed.lineHeight === 'number' &&
        parsed.lineHeight >= 1.4 &&
        parsed.lineHeight <= 2.4
          ? parsed.lineHeight
          : DEFAULT_PREFS.lineHeight,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function savePrefs(prefs: ReaderPrefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略存储空间不足或无痕模式异常
  }
}

function applyPrefs(prefs: ReaderPrefs): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', prefs.theme);
  root.style.setProperty('--reader-font-size', `${prefs.fontSize}px`);
  root.style.setProperty('--reader-line-height', String(prefs.lineHeight));
  root.style.setProperty('--reader-font-family', FONT_CSS_MAP[prefs.fontFamily]);

  const sizeEl = document.getElementById('rd-font-size-value');
  if (sizeEl) sizeEl.textContent = `${prefs.fontSize}px`;

  document.querySelectorAll<HTMLButtonElement>('[data-set-theme]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.setTheme === prefs.theme));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-set-font]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.setFont === prefs.fontFamily));
  });
  document.querySelectorAll<HTMLButtonElement>('[data-set-line-height]').forEach((btn) => {
    const value = Number(btn.dataset.setLineHeight);
    btn.setAttribute('aria-pressed', String(Math.abs(value - prefs.lineHeight) < 0.01));
  });
}

export function initReaderDock(): void {
  const trigger = document.getElementById('reader-dock-trigger') as HTMLButtonElement | null;
  const drawer = document.getElementById('reader-drawer') as HTMLElement | null;
  const backdrop = document.getElementById('reader-drawer-backdrop') as HTMLElement | null;
  const closeBtn = document.getElementById('reader-drawer-close') as HTMLButtonElement | null;
  if (!trigger || !drawer || !backdrop) return;

  let prefs = loadPrefs();
  applyPrefs(prefs);
  let isOpen = false;

  const setOpen = (next: boolean): void => {
    if (isOpen === next) return;
    isOpen = next;
    drawer.dataset.open = String(next);
    drawer.setAttribute('aria-hidden', String(!next));
    backdrop.dataset.open = String(next);
    trigger.dataset.drawerOpen = String(next);
    trigger.setAttribute('aria-expanded', String(next));

    if (next) {
      closeBtn?.focus({ preventScroll: true });
    } else {
      trigger.focus({ preventScroll: true });
    }
  };

  trigger.addEventListener('click', () => setOpen(!isOpen));
  closeBtn?.addEventListener('click', () => setOpen(false));
  backdrop.addEventListener('click', () => setOpen(false));

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      setOpen(false);
    }
  });

  drawer.addEventListener('click', (event) => {
    const target = event.target as HTMLElement | null;
    const button = target?.closest('button');
    if (!button) return;

    if (button.dataset.setTheme && isThemeId(button.dataset.setTheme)) {
      prefs = { ...prefs, theme: button.dataset.setTheme };
    } else if (button.dataset.fontSizeStep) {
      const step = Number(button.dataset.fontSizeStep);
      const nextSize = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, prefs.fontSize + step));
      prefs = { ...prefs, fontSize: nextSize };
    } else if (button.dataset.setFont && isFontId(button.dataset.setFont)) {
      prefs = { ...prefs, fontFamily: button.dataset.setFont };
    } else if (button.dataset.setLineHeight) {
      const nextHeight = Number(button.dataset.setLineHeight);
      if (!Number.isNaN(nextHeight)) {
        prefs = { ...prefs, lineHeight: nextHeight };
      }
    } else if ('resetPrefs' in button.dataset) {
      prefs = { ...DEFAULT_PREFS };
    } else {
      return;
    }

    applyPrefs(prefs);
    savePrefs(prefs);
  });
}
