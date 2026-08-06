const logger = require('../logger');

const { ERROR_MESSAGES } = require('../constants');

const authenticateAPI = (req, res, next) => {
    try {
        const apiKey = req.headers['x-api-key'];
        const validKey = process.env.API_SECRET_KEY;

        if (!validKey) {
            logger.error('API_SECRET_KEY is not set in .env file!');
            return res.status(500).json({ error: ERROR_MESSAGES.CONFIG_ERROR });
        }

        if (!apiKey || apiKey !== validKey) {
            logger.warn(`Failed API login attempt with key: ${apiKey}`);
            return res.status(401).json({ error: ERROR_MESSAGES.UNAUTHORIZED });
        }
        next();
    } catch (error) {
        logger.error(`Error in authenticateAPI middleware: ${error.message}`);
        return res.status(500).json({ error: ERROR_MESSAGES.INTERNAL_SERVER_ERROR });
    }
};

module.exports = { authenticateAPI };
