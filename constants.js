// const EXPORT_DIR_PATH = 'D:\\Developer\\Akshita\\AIOrder';
const EXPORT_DIR_PATH = 'C:\\Users\\akshita\\Downloads\\AiOrder';
const COMMAND_NAME = '!exportChat';
const MEDIA_TYPES = new Set(['image', 'video', 'audio', 'document', 'ptt', 'sticker', 'gif']);
const LOG_LEVELS = {
    DEBUG: 0,
    INFO: 1,
    WARN: 2,
    ERROR: 3
};
const CURRENT_LOG_LEVEL = LOG_LEVELS.INFO;

const ERROR_MESSAGES = {
    UNAUTHORIZED: 'Unauthorized: Invalid API Key',
    CONFIG_ERROR: 'Server configuration error: API_SECRET_KEY is missing',
    CLIENT_NOT_READY: 'WhatsApp client is still initializing, please wait until "Client is ready!" appears in logs.',
    MISSING_TARGET: 'Phone number, groupId, or groupName is required',
    INVALID_PHONE: 'Invalid phone number. Use digits with country code',
    NUMBER_NOT_REGISTERED: (phone) => `Phone number ${phone} is not registered on WhatsApp`,
    GROUP_FETCH_FAILED: 'Failed to fetch groups from WhatsApp. Internal client error.',
    MULTIPLE_GROUPS: (name, matches) => `Multiple groups found matching '${name}'. Please be more specific. Matches: ${matches}`,
    GROUP_NOT_FOUND: (name) => `Could not find any group matching name: ${name}`,
    INTERNAL_SERVER_ERROR: 'An unexpected internal server error occurred.'
};

const API_PAYLOAD_LIMIT = '500mb';

module.exports = {
    EXPORT_DIR_PATH,
    COMMAND_NAME,
    MEDIA_TYPES,
    LOG_LEVELS,
    CURRENT_LOG_LEVEL,
    ERROR_MESSAGES,
    API_PAYLOAD_LIMIT
};
