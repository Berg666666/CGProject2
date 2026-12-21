/**
 * 键盘映射：一个按键事件输入，一个命令输出。
 *
 * 有意不依赖 DOM、定时器和应用状态，使整个映射可以在 Node 中验证
 * （`research/verify.ts`）；`input.ts` 只负责监听器，`main.ts` 负责播放状态机。
 *
 * 让按键绑定保持可预期的规则：
 *   - 面键放在左手上，采用玩家熟悉的布局：
 *     `W`/`S` 前和后，`A`/`D` 左和右，`E`/`Q` 上和下；
 *   - 每个面键对应三种手势：直接按 = 顺时针 90°，`Shift` = 逆时针 90°，
 *     连续按两次同一个面（在 `DOUBLE_TAP_MS` 内）= 180°；
 *   - 命令键放在右手和 `Enter` 上，这样手不必为最常用的两个键移动
 *     （`R` 打乱，`F` 重置）；
 *   - 带修饰键的按压属于浏览器：`Ctrl`/`Meta` 是页面和操作系统快捷键
 *     （`Ctrl+R` 会在页面收到之前就刷新），`Alt` 打开菜单，
 *     因此这些键都不能被劫持为魔方手势；
 *   - 输入到表单控件或活动 IME 中的按键属于该控件；
 *   - 自动重复仅允许用于拖动时间轴的按键，绝不用于转动面。
 */
import type { Face, Move } from '../cube/CubeState.ts';

/** 重放光标的翻页步长。 */
export const PAGE_STEPS = 10;

/**
 * 将同一面的两次按压识别为一次 180° 转动的窗口。
 *
 * 长到足以容纳有意的双击（两次按压间隔约 250 ms），
 * 短到足以让相隔片刻的两次独立 90° 转动保持分离。
 */
export const DOUBLE_TAP_MS = 320;

export type KeyAction =
  | { type: 'none' }
  | { type: 'turn'; move: Move }
  | { type: 'playPause' }
  | { type: 'scramble' }
  | { type: 'reset' }
  | { type: 'step'; delta: number }
  | { type: 'seekEdge'; edge: 'start' | 'end' }
  | { type: 'speed'; delta: 1 | -1 }
  | { type: 'cycleView' }
  | { type: 'toggleHelp' }
  | { type: 'explode' }
  | { type: 'solve' }
  | { type: 'compare' }
  | { type: 'escape' };

const NONE: KeyAction = { type: 'none' };

/** 足以判断 KeyboardEvent 含义的最小结构。 */
export interface KeyEventLike {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  /** IME 正在组合输入时为 true；该按键属于 IME。 */
  isComposing?: boolean;
  /** 事件目标；只关心其标签名（表单控件保留按键）。 */
  target?: unknown;
}

/**
 * 左手上的面键。
 *
 * `W`/`S` 控制前后面，`A`/`D` 控制左右面，`E`/`Q` 控制上下面——
 * 这是人们已经习惯的移动布局，因此手不必再学一套坐标系。
 */
const FACE_KEYS: Record<string, Face> = {
  q: 'D', // 下
  e: 'U', // 上
  w: 'F', // 前
  a: 'L', // 左
  s: 'B', // 后
  d: 'R', // 右
};

/** 右手上的命令，外加最常用动作的 `Enter`。 */
const COMMAND_KEYS: Record<string, KeyAction> = {
  r: { type: 'scramble' },
  f: { type: 'reset' },
  v: { type: 'cycleView' },
  b: { type: 'explode' },
  x: { type: 'compare' },
};

/**
 * 按住按键本身就是目的的那些键：拖动时间轴，或逐级调高/调低重放速度。
 */
const REPEATABLE = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
]);

function isFormControl(target: unknown): boolean {
  const tag = (target as { tagName?: unknown } | null | undefined)?.tagName;
  // 获得焦点的 <button> 拥有 Enter 和空格，这样 Tab + Enter 会激活按钮，
  // 而不是触发表局的“求解”/“播放”快捷键。鼠标点击会让按钮失焦
  // （参见 `panel.ts`），因此鼠标用户仍然保留快捷键。
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON';
}

/**
 * 字面量 `?` 是文本而不是命令的字段。
 *
 * 当前 HUD 没有常驻可见的文本输入框（导入 facelet 字符串会打开一个模态
 * textarea），但文本输入必须保留自己的 `?`；滑块、下拉框和复选框从不属于此类。
 */
function isTextEntry(target: unknown): boolean {
  const element = target as { tagName?: string; type?: string } | null | undefined;
  if (!element) return false;
  if (element.tagName === 'TEXTAREA') return true;
  if (element.tagName !== 'INPUT') return false;

  const type = (element.type ?? 'text').toLowerCase();
  return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file'].includes(type);
}

/**
 * `?` 是唯一必须随处生效的快捷键：它是一个视图命令，而 `<select>`
 * 或速度滑块被点击后会保留键盘焦点，所以简单的表单控件保护会悄悄禁用帮助卡片。
 *
 * 也接受 `Shift+/` 和全角 `？`，因为中文 IME 经常输出全角形式，
 * 而某些键盘布局会把带 Shift 的按键报告为 `/` 而不是 `?`。
 */
function isHelpKey(event: KeyEventLike): boolean {
  return event.key === '?' || event.key === '？' || (event.key === '/' && event.shiftKey === true);
}

export function resolveKey(event: KeyEventLike): KeyAction {
  if (event.isComposing) return NONE;

  // Escape 是全局“退出”键：即使下拉框或滑块有焦点也必须生效，
  // 否则点击速度滑块会悄悄禁用退出对比模式的唯一途径。
  if (event.key === 'Escape') return { type: 'escape' };

  if (event.repeat && !REPEATABLE.has(event.key)) return NONE;

  // 帮助切换和 Escape 放在一起、位于表单控件保护之前，原因相同：
  // 这些控件从不消费 `?`，却确实会保留焦点。
  if (isHelpKey(event) && !isTextEntry(event.target)) return { type: 'toggleHelp' };

  if (isFormControl(event.target)) return NONE;

  // 修饰键按压属于浏览器/操作系统。`Ctrl+R` 之类的组合甚至不会到达页面，
  // 因此魔方手势绝不能依赖修饰键；180° 转动改为双击（参见 `shouldMerge`）。
  if (event.ctrlKey || event.metaKey || event.altKey) return NONE;

  switch (event.key) {
    case ' ':
      return { type: 'playPause' };
    case 'Enter':
      return { type: 'solve' };
    case 'ArrowLeft':
      return { type: 'step', delta: -1 };
    case 'ArrowRight':
      return { type: 'step', delta: 1 };
    case 'ArrowUp':
      return { type: 'speed', delta: 1 };
    case 'ArrowDown':
      return { type: 'speed', delta: -1 };
    case 'PageUp':
      return { type: 'step', delta: -PAGE_STEPS };
    case 'PageDown':
      return { type: 'step', delta: PAGE_STEPS };
    case 'Home':
      return { type: 'seekEdge', edge: 'start' };
    case 'End':
      return { type: 'seekEdge', edge: 'end' };
    default:
      break;
  }

  const lower = event.key.toLowerCase();

  const face = FACE_KEYS[lower];
  if (face) {
    return { type: 'turn', move: { face, turns: event.shiftKey ? 3 : 1 } };
  }

  // 带 Shift 的字母是不同的按键（`Shift+R` 是大写 R），
  // 没有命令绑定到这种按键：`Shift` 只属于面键手势。
  if (event.shiftKey) return NONE;

  return COMMAND_KEYS[lower] ?? NONE;
}

/**
 * 一次面按压是否应该把上一次按压扩展成 180° 转动。
 *
 * 保持为纯函数以便在 Node 中断言：调用方提供上一次的面和两个时间戳。
 * 只有两个相同的 90° 转动才会合并；`R` 后接 `R'` 是抵消，
 * `R` 后接 `U` 是两个不同的层。
 */
export function shouldMerge(
  previous: Face | null,
  previousAt: number,
  move: Move,
  now: number,
): boolean {
  if (!previous || previous !== move.face) return false;
  if (move.turns !== 1) return false;
  return now - previousAt <= DOUBLE_TAP_MS;
}
