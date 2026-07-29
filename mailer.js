'use strict';
require('dotenv').config();
const nodemailer = require('nodemailer');
const fs = require('fs');
const path = require('path');

const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT, 10),
    secure: false,
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
    },
});

const FROM = `"${process.env.SMTP_FROM_NAME || 'AI Manager'}" <${process.env.SMTP_FROM_EMAIL}>`;
const TO   = process.env.ALERT_TO_EMAIL;

function baseHtml(title, bodyContent) {
    return `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;border:1px solid #e0e0e0;border-radius:8px;overflow:hidden;">
        <div style="background:#075e54;padding:20px 24px;">
            <h2 style="color:#fff;margin:0;">WhatsApp Monitor</h2>
        </div>
        <div style="padding:24px;">
            <h3 style="color:#333;">${title}</h3>
            ${bodyContent}
        </div>
        <div style="background:#f5f5f5;padding:12px 24px;font-size:12px;color:#888;">
            Sent automatically by your WhatsApp AI Manager • ${new Date().toLocaleString('en-IN')}
        </div>
    </div>`;
}

const CRASH_THROTTLE_FILE = path.join(__dirname, '.last_crash_mail');
const CRASH_THROTTLE_MS = 30 * 60 * 1000; // 30 minutes

async function sendCrashAlert(errorMessage) {
    try {
        if (fs.existsSync(CRASH_THROTTLE_FILE)) {
            const lastSent = parseInt(fs.readFileSync(CRASH_THROTTLE_FILE, 'utf8'), 10);
            if (!isNaN(lastSent) && (Date.now() - lastSent) < CRASH_THROTTLE_MS) {
                console.log('[Mailer] Crash alert throttled (sent within last 30 mins).');
                return;
            }
        }
        
        fs.writeFileSync(CRASH_THROTTLE_FILE, Date.now().toString());

        await transporter.sendMail({
            from: FROM,
            to: TO,
            subject: 'WhatsApp Monitor Crashed!',
            html: baseHtml(
                'Script Crashed',
                `<p>Your WhatsApp monitor has crashed and will be restarted automatically by PM2.</p>
                 <p><strong>Error:</strong></p>
                 <pre style="background:#fff3cd;padding:12px;border-radius:4px;font-size:13px;overflow-x:auto;">${errorMessage}</pre>
                 <p>If this keeps happening, check your PM2 logs with: <code>pm2 logs whatsapp-monitor</code></p>`
            ),
        });
        console.log('[Mailer] Crash alert sent.');
    } catch (e) {
        console.error('[Mailer] Failed to send crash alert:', e.message);
    }
}

async function sendAuthRequiredAlert() {
    try {
        await transporter.sendMail({
            from: FROM,
            to: TO,
            subject: 'WhatsApp Re-Authentication Required',
            html: baseHtml(
                'Authentication Required',
                `<p>Your WhatsApp monitor requires re-authentication.</p>
                 <p><strong>Please log into your server/console to scan the live QR code.</strong></p>
                 <p style="color:#888;font-size:13px;">WhatsApp QR codes expire every 60 seconds, so you must scan it directly from the console.</p>
                 <p style="color:#e53935;font-size:13px;"><strong>You will receive a reminder every 30 minutes until this is resolved.</strong></p>`
            )
        });
        console.log('[Mailer] Auth alert sent.');
    } catch (e) {
        console.error('[Mailer] Failed to send auth alert:', e.message);
    }
}

async function sendAuthReminderAlert() {
    try {
        await transporter.sendMail({
            from: FROM,
            to: TO,
            subject: 'Reminder: WhatsApp Authentication Still Pending',
            html: baseHtml(
                'Authentication Reminder',
                `<p>Your WhatsApp monitor is <strong>still waiting</strong> for you to authenticate. The monitor is paused until you do.</p>
                 <p><strong>Please log into your server/console to scan the live QR code.</strong></p>`
            )
        });
        console.log('[Mailer] Auth reminder sent.');
    } catch (e) {
        console.error('[Mailer] Failed to send auth reminder:', e.message);
    }
}

async function sendAuthSuccess() {
    try {
        await transporter.sendMail({
            from: FROM,
            to: TO,
            subject: 'WhatsApp Monitor is Back Online',
            html: baseHtml(
                'Authentication Successful',
                `<p>Great news! Your WhatsApp monitor has been successfully authenticated and is now <strong>back online</strong> monitoring all messages.</p>`
            ),
        });
        console.log('[Mailer] Auth success email sent.');
    } catch (e) {
        console.error('[Mailer] Failed to send auth success email:', e.message);
    }
}

async function sendDisconnectAlert(reason) {
    try {
        await transporter.sendMail({
            from: FROM,
            to: TO,
            subject: 'WhatsApp Monitor Disconnected',
            html: baseHtml(
                'WhatsApp Disconnected',
                `<p>Your WhatsApp monitor has been <strong>disconnected</strong>. It will attempt to reconnect automatically.</p>
                 <p><strong>Reason:</strong> <code>${reason || 'Unknown'}</code></p>
                 <p>If the monitor requires re-authentication, you will receive a QR code email shortly.</p>`
            ),
        });
        console.log('[Mailer] Disconnect alert sent.');
    } catch (e) {
        console.error('[Mailer] Failed to send disconnect alert:', e.message);
    }
}

module.exports = { sendCrashAlert, sendAuthRequiredAlert, sendAuthReminderAlert, sendAuthSuccess, sendDisconnectAlert };
