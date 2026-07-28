const { LOG_LEVELS, CURRENT_LOG_LEVEL } = require('./constants');

const logger = {
    debug: (...args) => {
        if (CURRENT_LOG_LEVEL <= LOG_LEVELS.DEBUG) {
            console.debug(`[${new Date().toISOString()}] [DEBUG]`, ...args);
        }
    },
    info: (...args) => {
        if (CURRENT_LOG_LEVEL <= LOG_LEVELS.INFO) {
            console.log(`[${new Date().toISOString()}] [INFO]`, ...args);
        }
    },
    warn: (...args) => {
        if (CURRENT_LOG_LEVEL <= LOG_LEVELS.WARN) {
            console.warn(`[${new Date().toISOString()}] [WARN]`, ...args);
        }
    },
    error: (...args) => {
        if (CURRENT_LOG_LEVEL <= LOG_LEVELS.ERROR) {
            console.error(`[${new Date().toISOString()}] [ERROR]`, ...args);
        }
    }
};

module.exports = logger;
