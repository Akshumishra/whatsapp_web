// const EXPORT_DIR_PATH = 'D:\\Developer\\Akshita\\AIOrder';
const EXPORT_DIR_PATH = 'E:\\AI_Orders';
const COMMAND_NAME = '!exportChat';
const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'ptt', 'sticker', 'gif']);
const LOG_LEVELS = {
    DEBUG: 0,
    INFO: 1,
    WARN: 2,
    ERROR: 3
};
const CURRENT_LOG_LEVEL = LOG_LEVELS.INFO;

module.exports = {
    EXPORT_DIR_PATH,
    COMMAND_NAME,
    MEDIA_TYPES,
    LOG_LEVELS,
    CURRENT_LOG_LEVEL
};
