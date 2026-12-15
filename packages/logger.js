// ============================================================================
// 日志模块
//
// 提供分级日志，落盘到插件配置目录下的 logs/mln_watchtower.log，超 256KB 轮转为 .log.1。
// 文件读写走 Tools.Files（write(path, text, true) 即追加，父目录自动创建）；时间取设备时区。
// 复用 mln_discipline/packages/logger.js：改日志文件名与配置目录 id，另加一个统一时区口 offsetAsync。
// 被 main.js、watch.js、store.js、usage.js、report.js 调用；日志自身任何失败都静默，不影响业务。
//
// 作者：      @Wujee001
// 创建日期：  2026-12-11（最近更新 2026-12-14）
// 版本：      1.2.5
//
// 许可证：MIT License, Copyright (c) 2026 Wujee001
// ============================================================================

'use strict';

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 日志级别，数值越大越严重。 */
const LEVELS = { DEBUG: 10, INFO: 20, WARN: 30, ERROR: 40 };

/** 单个日志文件的大小上限（字节），超过后轮转为 .log.1。 */
const MAX_LOG_BYTES = 256 * 1024;

/** 默认级别。 */
const DEFAULT_LEVEL = 'INFO';

/** 单条正文最大字符数，超出截断（防止长文案混进日志）。 */
const MAX_MESSAGE_CHARS = 500;

/** 文件名约定。 */
const FILE_LOG = 'mln_watchtower.log';
const FILE_PREV = 'mln_watchtower.log.1';

// ---------------------------------------------------------------------------
// 内部状态
// ---------------------------------------------------------------------------

/** 写盘串行队列，避免两条日志交叉写。 */
let chain = Promise.resolve();

/** 各日志文件的字节计数：{ [path]: { bytes, known } }。 */
const sizes = {};

/** 共享实例。 */
let shared = null;

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

/** 时区偏移缓存（毫秒）；null 表示还没算出来。 */
let tzCache = null;

/**
 * 从 Java 桥取设备时区偏移。QuickJS 的 Date 本地方法可能按 UTC 走，所以不能信 new Date()。
 * @returns {number|null} 偏移毫秒；取不到返回 null
 */
function javaOffset() {
  try {
    const timezone = Java.callStatic('java.util.TimeZone', 'getDefault');
    const value = Number(timezone.getOffset(Date.now()));
    return isFinite(value) ? value : null;
  } catch (error) {
    return null;
  }
}

/**
 * 同步取时区偏移，只认缓存与 Java 桥；拿不到返回 null，由调用方决定怎么标。
 * 写日志走这条，不能为了一行日志去起一次 shell。
 * @returns {number|null} 偏移毫秒
 */
function offsetMs() {
  if (tzCache !== null) {
    return tzCache;
  }
  const value = javaOffset();
  if (value !== null) {
    tzCache = value;
  }
  return value;
}

/**
 * 异步取时区偏移：Java 桥优先，失败回退 shell 的 date +%z（形如 +0800），结果缓存。
 * 两条都失败按 0（UTC）处理并记住，免得每次重试。
 * 全插件只保留这一处时区定义，usage 那边直接调它。
 * @returns {Promise<number>} 偏移毫秒
 */
async function offsetAsync() {
  const cached = offsetMs();
  if (cached !== null) {
    return cached;
  }
  if (typeof Tools !== 'undefined' && Tools && Tools.System && typeof Tools.System.shell === 'function') {
    try {
      const result = await Tools.System.shell('date +%z');
      const text = typeof result === 'string'
        ? result
        : (result && typeof result.output === 'string' ? result.output : '');
      const hit = String(text || '').trim().match(/^([+-])(\d{2})(\d{2})$/);
      if (hit) {
        const sign = hit[1] === '-' ? -1 : 1;
        tzCache = sign * (Number(hit[2]) * 3600 + Number(hit[3]) * 60) * 1000;
        return tzCache;
      }
    } catch (error) {
      // 落到下面的 0
    }
  }
  tzCache = 0;
  return tzCache;
}

/**
 * 两位补零。
 * @param {number} value - 数字
 * @returns {string} 两位字符串
 */
function pad2(value) {
  return value < 10 ? '0' + value : String(value);
}

/**
 * 拼出可读时间戳：2026-12-11 21:03:11。时区未知时尾部加 ~ 标记。
 * @returns {string} 时间戳
 */
function nowText() {
  const offset = offsetMs();
  const base = offset === null ? new Date() : new Date(Date.now() + offset);
  const pick = offset === null
    ? [base.getFullYear(), base.getMonth(), base.getDate(), base.getHours(), base.getMinutes(), base.getSeconds()]
    : [base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), base.getUTCHours(), base.getUTCMinutes(), base.getUTCSeconds()];
  const text = pick[0] + '-' + pad2(pick[1] + 1) + '-' + pad2(pick[2]) + ' '
    + pad2(pick[3]) + ':' + pad2(pick[4]) + ':' + pad2(pick[5]);
  return offset === null ? text + '~' : text;
}

/**
 * UTF-8 字节数估算：非 ASCII 按 3 字节，其余按 1 字节。
 * @param {string} text - 文本
 * @returns {number} 字节数
 */
function byteLen(text) {
  let total = 0;
  for (let i = 0; i < text.length; i += 1) {
    total += text.charCodeAt(i) > 127 ? 3 : 1;
  }
  return total;
}

/**
 * 取日志文件当前字节数；取不到（不存在等）返回 -1。
 * 宿主 Tools.Files.info 返回 FileInfoData { size, ... }，size 是数字；兼容纯文本形态的命令行输出。
 * @param {string} logPath - 日志路径
 * @returns {Promise<number>} 字节数
 */
async function sizeOf(logPath) {
  try {
    const result = await Tools.Files.info(String(logPath || ''));
    if (result && typeof result.size === 'number') {
      return result.size;
    }
    const text = typeof result === 'string'
      ? result
      : (result && (result.content || result.output)) || '';
    const match = String(text).match(/size_bytes:\s*(\d+)/);
    if (match) {
      return Number(match[1]);
    }
  } catch (error) {
    // info 不可用时退到读全文估长度，避免轮转静默失效
  }
  try {
    const raw = await Tools.Files.read(String(logPath || ''));
    const text = typeof raw === 'string' ? raw : (raw && (raw.content || '')) || '';
    return text ? byteLen(String(text)) : -1;
  } catch (error) {
    return -1;
  }
}

/**
 * 由日志路径推出轮转目标路径。
 * @param {string} logPath - 日志路径
 * @returns {string} 轮转路径
 */
function prevPath(logPath) {
  return logPath.indexOf(FILE_LOG) >= 0
    ? logPath.replace(FILE_LOG, FILE_PREV)
    : logPath + '.1';
}

// ---------------------------------------------------------------------------
// 公开接口
// ---------------------------------------------------------------------------

/**
 * 按级别格式化一行日志文本。
 * @param {string} level - LEVELS 的键
 * @param {string} message - 日志正文
 * @returns {string} 单行文本（含换行）
 */
function format(level, message) {
  const key = String(level || '').toUpperCase();
  const tag = LEVELS[key] ? key : DEFAULT_LEVEL;
  let body = message === undefined || message === null ? '' : String(message);
  body = body.replace(/[\r\n]+/g, ' ').trim();
  if (body.length > MAX_MESSAGE_CHARS) {
    body = body.slice(0, MAX_MESSAGE_CHARS) + '…(truncated)';
  }
  return nowText() + ' [' + tag + '] ' + body + '\n';
}

/**
 * 超过上限时把 .log 轮转为 .log.1。
 * @param {string} logPath - 日志文件绝对路径
 * @param {number} [incoming] - 即将写入的字节数
 * @returns {Promise<boolean>} 是否发生了轮转
 */
async function rotateIfNeeded(logPath, incoming) {
  const record = sizes[logPath] || (sizes[logPath] = { bytes: 0, known: false });
  if (!record.known) {
    const size = await sizeOf(logPath);
    record.bytes = size > 0 ? size : 0;
    record.known = true;
  }
  const add = Number(incoming) || 0;
  if (record.bytes === 0 || record.bytes + add <= MAX_LOG_BYTES) {
    return false;
  }
  try {
    await Tools.Files.deleteFile(prevPath(logPath), false);
  } catch (error) {
    // 旧备份不存在即可
  }
  try {
    await Tools.Files.move(logPath, prevPath(logPath));
  } catch (error) {
    return false;
  }
  record.bytes = 0;
  return true;
}

/**
 * 追加一行到日志文件（排队执行，失败静默）。
 * @param {string} logPath - 日志文件绝对路径
 * @param {string} line - 单行文本
 * @returns {Promise<void>}
 */
function appendLine(logPath, line) {
  const path = String(logPath || '');
  const text = String(line || '');
  if (!path || !text) {
    return Promise.resolve();
  }
  chain = chain.then(async () => {
    try {
      await rotateIfNeeded(path, byteLen(text));
      await Tools.Files.write(path, text, true);
      const record = sizes[path];
      if (record) {
        record.bytes += byteLen(text);
      }
    } catch (error) {
      // 日志写不进去不能把业务搞崩
    }
  }).catch(() => {});
  return chain;
}

/**
 * 读取日志尾部若干行，供面板展示。
 * @param {string} logPath - 日志文件绝对路径
 * @param {number} [maxLines] - 最多返回行数，默认 50
 * @returns {Promise<string[]>} 行数组
 */
async function readTail(logPath, maxLines) {
  const limit = Number(maxLines) > 0 ? Math.floor(Number(maxLines)) : 50;
  try {
    const result = await Tools.Files.read(String(logPath || ''));
    const text = typeof result === 'string'
      ? result
      : (result && typeof result.content === 'string' ? result.content : '');
    if (!text) {
      return [];
    }
    const lines = text.split(/\r?\n/).filter((item) => item.length > 0);
    return lines.slice(Math.max(0, lines.length - limit));
  } catch (error) {
    return [];
  }
}

/**
 * 创建 logger 实例。
 * @param {object} [options] - { dir, path, level }
 * @returns {object} 带 debug/info/warn/error 的实例
 */
function createLogger(options) {
  const opts = options || {};
  const levelName = LEVELS[String(opts.level || DEFAULT_LEVEL).toUpperCase()]
    ? String(opts.level).toUpperCase()
    : DEFAULT_LEVEL;
  const min = LEVELS[levelName];
  const dir = opts.dir ? String(opts.dir).replace(/\/+$/, '') : '';
  const path = opts.path ? String(opts.path) : (dir ? dir + '/logs/' + FILE_LOG : '');

  const logger = { path, level: levelName };
  Object.keys(LEVELS).forEach((name) => {
    logger[name.toLowerCase()] = (message) => {
      if (LEVELS[name] < min || !path) {
        return Promise.resolve();
      }
      return appendLine(path, format(name, message));
    };
  });
  return logger;
}

/**
 * 取共享实例（懒初始化，取配置目录失败时 path 为空，日志自动静默）。
 * @returns {object} logger 实例
 */
function sharedLogger() {
  if (shared) {
    return shared;
  }
  let dir = '';
  try {
    dir = ToolPkg.getConfigDir('mln_watchtower') || '';
  } catch (error) {
    dir = '';
  }
  shared = createLogger({ dir });
  return shared;
}

// ---------------------------------------------------------------------------
// 导出
//
// 对外只暴露「写一行日志」和「读日志尾部」两组能力；LEVELS / 轮转 / 格式化都是内部细节。
// ---------------------------------------------------------------------------

exports.readTail = readTail;
exports.offsetAsync = offsetAsync;
exports.debug = (message) => sharedLogger().debug(message);
exports.info = (message) => sharedLogger().info(message);
exports.warn = (message) => sharedLogger().warn(message);
exports.error = (message) => sharedLogger().error(message);
exports.logPath = () => sharedLogger().path;
