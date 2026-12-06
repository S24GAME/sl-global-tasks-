/**
 * SL Global Tasks - Telegram Bot
 * Commands, menus, inline keyboards, Mini App launcher
 */

const TelegramBot = require('node-telegram-bot-api');
const config = require('../config');
const User = require('../models/User');
const Task = require('../models/Task');
const Withdraw = require('../models/Withdraw');
const { isAdminTelegramId } = require('../utils/telegramAuth');
const kb = require('./keyboards');

let bot = null;

function getWebAppUrl() {
  return process.env.WEBAPP_URL || config.baseUrl || '';
}

function startBot() {
  const token = config.telegram.botToken;
  if (!token) {
    console.warn('⚠️ TELEGRAM_BOT_TOKEN not set — Telegram bot disabled');
    return null;
  }

  const useWebhook = process.env.TELEGRAM_WEBHOOK_URL;
  bot = new TelegramBot(token, {
    polling: !useWebhook,
    filepath: false
  });

  registerCommands(bot);
  registerTextHandlers(bot);
  registerCallbacks(bot);
  setBotCommands(bot).catch(e => console.warn('setMyCommands:', e.message));

  bot.on('polling_error', (err) => {
    console.error('[Bot polling]', err.message);
  });

  console.log('✅ Telegram bot started' + (useWebhook ? ' (webhook mode)' : ' (polling)'));
  return bot;
}

async function setBotCommands(botInstance) {
  await botInstance.setMyCommands([
    { command: 'start', description: 'Start / Open menu' },
    { command: 'help', description: 'Help & commands' },
    { command: 'menu', description: 'Main menu' },
    { command: 'profile', description: 'Your profile' },
    { command: 'wallet', description: 'Wallet & balance' },
    { command: 'tasks', description: 'Available tasks' },
    { command: 'leaderboard', description: 'Top earners' },
    { command: 'withdraw', description: 'Request withdraw' },
    { command: 'history', description: 'Withdraw history' },
    { command: 'referral', description: 'Referral program' },
    { command: 'settings', description: 'Settings' },
    { command: 'support', description: 'Support' },
    { command: 'language', description: 'Language' },
    { command: 'notifications', description: 'Notifications' }
  ]);
}

async function ensureUser(msg) {
  const from = msg.from || msg;
  const telegramId = String(from.id);
  let user = await User.findByTelegramId(telegramId);
  if (!user) {
    user = await User.create({
      telegramId,
      firstName: from.first_name || '',
      lastName: from.last_name || '',
      username: from.username || '',
      languageCode: from.language_code || 'en',
      isPremium: !!from.is_premium
    });
  } else {
    await User.update(user.id, {
      firstName: from.first_name || user.firstName,
      username: from.username || user.username,
      lastActiveAt: new Date().toISOString()
    });
    user = await User.findById(user.id);
  }
  return user;
}

function registerCommands(botInstance) {
  botInstance.onText(/\/start(?:\s+(.+))?/, async (msg, match) => {
    try {
      const user = await ensureUser(msg);
      const ref = match && match[1];
      if (ref && ref.startsWith('REF') && !user.referredBy) {
        try {
          const all = await User.getAll(500);
          const referrer = all.find(u => u.referralCode === ref && u.id !== user.id);
          if (referrer) {
            await User.update(user.id, { referredBy: referrer.id });
            await User.update(referrer.id, { referrals: (referrer.referrals || 0) + 1 });
          }
        } catch (e) {}
      }

      const webApp = getWebAppUrl();
      const name = user.firstName || user.username || 'there';
      const text =
        `👋 Welcome to *SL Global Tasks*, ${escapeMd(name)}!\n\n` +
        `Complete microtasks, earn USD, and grow your trust score.\n\n` +
        `💰 Balance: *$${(user.wallet?.balance || 0).toFixed(2)}*\n` +
        `⭐ Trust: *${user.trustScore || 50}*\n\n` +
        (webApp ? `Open the Mini App for the full experience 👇` : `Use the menu below to get started.`);

      await botInstance.sendMessage(msg.chat.id, text, {
        parse_mode: 'Markdown',
        reply_markup: kb.mainMenu(webApp)
      });
    } catch (err) {
      console.error('/start', err);
      await botInstance.sendMessage(msg.chat.id, 'Something went wrong. Please try again.');
    }
  });

  botInstance.onText(/\/help/, async (msg) => {
    const text =
      `*SL Global Tasks — Help*\n\n` +
      `/start — Open menu\n` +
      `/menu — Main menu\n` +
      `/tasks — Browse tasks\n` +
      `/wallet — Your balance\n` +
      `/withdraw — Request payout\n` +
      `/history — Withdraw history\n` +
      `/leaderboard — Top earners\n` +
      `/referral — Invite friends\n` +
      `/profile — Your profile\n` +
      `/settings — Preferences\n` +
      `/support — Contact support\n` +
      `/notifications — Alerts\n` +
      `/language — Language`;
    await botInstance.sendMessage(msg.chat.id, text, { parse_mode: 'Markdown' });
  });

  botInstance.onText(/\/menu/, async (msg) => {
    await ensureUser(msg);
    await botInstance.sendMessage(msg.chat.id, '📋 Main menu', {
      reply_markup: kb.mainMenu(getWebAppUrl())
    });
  });

  botInstance.onText(/\/profile/, async (msg) => {
    const user = await ensureUser(msg);
    await sendProfile(botInstance, msg.chat.id, user);
  });

  botInstance.onText(/\/wallet/, async (msg) => {
    const user = await ensureUser(msg);
    await sendWallet(botInstance, msg.chat.id, user);
  });

  botInstance.onText(/\/tasks/, async (msg) => {
    await ensureUser(msg);
    await sendTasks(botInstance, msg.chat.id);
  });

  botInstance.onText(/\/leaderboard/, async (msg) => {
    await ensureUser(msg);
    await sendLeaderboard(botInstance, msg.chat.id);
  });

  botInstance.onText(/\/withdraw/, async (msg) => {
    const user = await ensureUser(msg);
    const bal = user.wallet?.balance || 0;
    await botInstance.sendMessage(
      msg.chat.id,
      `💸 *Withdraw*\n\nAvailable: *$${bal.toFixed(2)}*\n\nMinimum: $1\n\nOpen the Mini App to submit a withdraw request with payment details.`,
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            getWebAppUrl()
              ? [{ text: 'Open Wallet', web_app: { url: getWebAppUrl() } }]
              : [{ text: '💰 Wallet', callback_data: 'wallet_refresh' }],
            [{ text: '« Back', callback_data: 'menu_home' }]
          ]
        }
      }
    );
  });

  botInstance.onText(/\/history/, async (msg) => {
    const user = await ensureUser(msg);
    const list = await Withdraw.getByUser(user.id, 10);
    if (!list.length) {
      await botInstance.sendMessage(msg.chat.id, '📜 No withdraw history yet.');
      return;
    }
    const lines = list.map(
      (w) => `• $${w.amount} · ${w.method} · *${w.status}* · ${formatDate(w.createdAt)}`
    );
    await botInstance.sendMessage(msg.chat.id, `📜 *Withdraw History*\n\n${lines.join('\n')}`, {
      parse_mode: 'Markdown'
    });
  });

  botInstance.onText(/\/referral/, async (msg) => {
    const user = await ensureUser(msg);
    await sendReferral(botInstance, msg.chat.id, user);
  });

  botInstance.onText(/\/settings/, async (msg) => {
    await ensureUser(msg);
    await botInstance.sendMessage(
      msg.chat.id,
      '⚙️ *Settings*\n\nTheme, notifications and language are managed in the Mini App.',
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            getWebAppUrl()
              ? [{ text: 'Open Settings', web_app: { url: getWebAppUrl() } }]
              : [],
            [{ text: '« Back', callback_data: 'menu_home' }]
          ].filter((r) => r.length)
        }
      }
    );
  });

  botInstance.onText(/\/support/, async (msg) => {
    await botInstance.sendMessage(
      msg.chat.id,
      '🆘 *Support*\n\nDescribe your issue here or open a ticket in the Mini App.\n\nOur team typically replies within 24 hours.',
      { parse_mode: 'Markdown' }
    );
  });

  botInstance.onText(/\/language/, async (msg) => {
    await botInstance.sendMessage(msg.chat.id, '🌐 Language settings are available in the Mini App Profile → Settings.');
  });

  botInstance.onText(/\/notifications/, async (msg) => {
    await botInstance.sendMessage(
      msg.chat.id,
      '🔔 Notifications are managed in the Mini App. You will also receive important updates here in chat.'
    );
  });

  botInstance.onText(/\/admin/, async (msg) => {
    const user = await ensureUser(msg);
    if (user.role !== 'admin' && user.role !== 'superadmin' && !isAdminTelegramId(user.telegramId)) {
      await botInstance.sendMessage(msg.chat.id, '⛔ Admin only.');
      return;
    }
    await botInstance.sendMessage(msg.chat.id, '🛡 *Admin Panel*', {
      parse_mode: 'Markdown',
      reply_markup: kb.adminInline()
    });
  });
}

function registerTextHandlers(botInstance) {
  botInstance.on('message', async (msg) => {
    if (!msg.text || msg.text.startsWith('/')) return;
    const text = msg.text.trim();

    try {
      if (text === '📋 Tasks' || text === 'Tasks') {
        await ensureUser(msg);
        await sendTasks(botInstance, msg.chat.id);
      } else if (text === '💰 Wallet' || text === 'Wallet') {
        const user = await ensureUser(msg);
        await sendWallet(botInstance, msg.chat.id, user);
      } else if (text === '🏆 Leaderboard' || text === 'Leaderboard') {
        await ensureUser(msg);
        await sendLeaderboard(botInstance, msg.chat.id);
      } else if (text === '👥 Referral' || text === 'Referral') {
        const user = await ensureUser(msg);
        await sendReferral(botInstance, msg.chat.id, user);
      } else if (text === '👤 Profile' || text === 'Profile') {
        const user = await ensureUser(msg);
        await sendProfile(botInstance, msg.chat.id, user);
      } else if (text === '⚙️ Settings' || text === 'Settings') {
        await botInstance.sendMessage(msg.chat.id, 'Open the Mini App for full settings.', {
          reply_markup: kb.mainMenu(getWebAppUrl())
        });
      } else if (text === '🆘 Support' || text === 'Support') {
        await botInstance.sendMessage(msg.chat.id, '🆘 Send your message and our team will help.');
      } else if (text === '🏠 Home' || text === 'Home') {
        await botInstance.sendMessage(msg.chat.id, '🏠 Home', {
          reply_markup: kb.mainMenu(getWebAppUrl())
        });
      }
    } catch (err) {
      console.error('text handler', err.message);
    }
  });
}

function registerCallbacks(botInstance) {
  botInstance.on('callback_query', async (query) => {
    const chatId = query.message?.chat?.id;
    const data = query.data || '';
    if (!chatId) return;

    try {
      await botInstance.answerCallbackQuery(query.id);

      if (data === 'menu_home') {
        await botInstance.sendMessage(chatId, '🏠 Menu', { reply_markup: kb.mainMenu(getWebAppUrl()) });
      } else if (data === 'tasks_refresh') {
        await sendTasks(botInstance, chatId);
      } else if (data.startsWith('task_view:')) {
        const taskId = data.split(':')[1];
        const task = await Task.findById(taskId);
        if (!task) {
          await botInstance.sendMessage(chatId, 'Task not found.');
          return;
        }
        await botInstance.sendMessage(
          chatId,
          `📋 *${escapeMd(task.title)}*\n\n${escapeMd(task.description || '')}\n\n💰 Reward: *$${task.reward}*\n📂 ${task.category || task.type || 'general'}`,
          { parse_mode: 'Markdown', reply_markup: kb.taskActions(taskId) }
        );
      } else if (data.startsWith('task_accept:')) {
        const taskId = data.split(':')[1];
        const user = await ensureUser(query);
        try {
          await Task.assignToUser(taskId, user.id);
          await botInstance.sendMessage(chatId, '✅ Task accepted! Submit proof when done.', {
            reply_markup: kb.taskActions(taskId)
          });
        } catch (e) {
          await botInstance.sendMessage(chatId, `⚠️ ${e.message}`);
        }
      } else if (data.startsWith('task_proof:') || data.startsWith('task_img:') || data.startsWith('task_vid:')) {
        const webApp = getWebAppUrl();
        await botInstance.sendMessage(
          chatId,
          '📤 Submit proof in the Mini App for the best experience (image/video upload + AI review).',
          {
            reply_markup: {
              inline_keyboard: webApp
                ? [[{ text: 'Open Mini App', web_app: { url: webApp } }], [{ text: '« Back', callback_data: 'tasks_refresh' }]]
                : [[{ text: '« Back', callback_data: 'tasks_refresh' }]]
            }
          }
        );
      } else if (data.startsWith('task_cancel:')) {
        await botInstance.sendMessage(chatId, 'Cancelled.', { reply_markup: kb.mainMenu(getWebAppUrl()) });
      } else if (data === 'wallet_refresh' || data === 'wallet_withdraw' || data === 'wallet_history') {
        const user = await ensureUser(query);
        if (data === 'wallet_history') {
          const list = await Withdraw.getByUser(user.id, 10);
          const lines = list.length
            ? list.map((w) => `• $${w.amount} · ${w.status}`).join('\n')
            : 'No history.';
          await botInstance.sendMessage(chatId, `📜 History\n\n${lines}`);
        } else {
          await sendWallet(botInstance, chatId, user);
        }
      } else if (data === 'menu_leaderboard') {
        await sendLeaderboard(botInstance, chatId);
      } else if (data === 'menu_referral') {
        const user = await ensureUser(query);
        await sendReferral(botInstance, chatId, user);
      } else if (data === 'admin_dash' || data === 'admin_proofs' || data === 'admin_withdraws') {
        const user = await ensureUser(query);
        if (user.role !== 'admin' && user.role !== 'superadmin' && !isAdminTelegramId(user.telegramId)) {
          await botInstance.sendMessage(chatId, '⛔ Admin only.');
          return;
        }
        if (data === 'admin_proofs') {
          const proofs = await Task.getPendingProofs(10);
          await botInstance.sendMessage(
            chatId,
            proofs.length ? `🔍 Pending proofs: ${proofs.length}\nReview in Mini App Admin panel.` : 'No pending proofs.'
          );
        } else if (data === 'admin_withdraws') {
          const list = await Withdraw.getPending(10);
          await botInstance.sendMessage(
            chatId,
            list.length ? `💸 Pending withdraws: ${list.length}` : 'No pending withdraws.'
          );
        } else {
          const users = await User.getAll(200);
          await botInstance.sendMessage(
            chatId,
            `📊 *Admin*\nUsers: ${users.length}\nOpen Mini App for full dashboard.`,
            { parse_mode: 'Markdown' }
          );
        }
      }
    } catch (err) {
      console.error('callback', err.message);
    }
  });
}

async function sendProfile(botInstance, chatId, user) {
  const text =
    `👤 *Profile*\n\n` +
    `Name: ${escapeMd(user.firstName || '')} ${escapeMd(user.lastName || '')}\n` +
    `Username: @${escapeMd(user.username || '—')}\n` +
    `ID: \`${user.telegramId}\`\n` +
    `Role: ${user.role || 'user'}\n` +
    `⭐ Trust: ${user.trustScore || 50}\n` +
    `✅ Tasks: ${user.completedTasks || 0}\n` +
    `💰 Earned: $${(user.wallet?.totalEarned || 0).toFixed(2)}`;
  await botInstance.sendMessage(chatId, text, {
    parse_mode: 'Markdown',
    reply_markup: kb.profileInline()
  });
}

async function sendWallet(botInstance, chatId, user) {
  const w = user.wallet || {};
  const text =
    `💰 *Wallet*\n\n` +
    `Balance: *$${(w.balance || 0).toFixed(2)}*\n` +
    `Earned: $${(w.totalEarned || 0).toFixed(2)}\n` +
    `Withdrawn: $${(w.totalWithdrawn || 0).toFixed(2)}`;
  await botInstance.sendMessage(chatId, text, {
    parse_mode: 'Markdown',
    reply_markup: kb.walletInline()
  });
}

async function sendTasks(botInstance, chatId) {
  const tasks = await Task.getActive(15);
  if (!tasks.length) {
    await botInstance.sendMessage(chatId, '📋 No tasks available right now. Check back later!');
    return;
  }
  await botInstance.sendMessage(chatId, `📋 *Available Tasks* (${tasks.length})`, {
    parse_mode: 'Markdown',
    reply_markup: kb.tasksInline(tasks)
  });
}

async function sendLeaderboard(botInstance, chatId) {
  const users = await User.getAll(100);
  const sorted = [...users].sort((a, b) => (b.wallet?.totalEarned || 0) - (a.wallet?.totalEarned || 0));
  const top = sorted.slice(0, 10);
  const medals = ['🥇', '🥈', '🥉'];
  const lines = top.map((u, i) => {
    const m = medals[i] || `${i + 1}.`;
    return `${m} ${escapeMd(u.username || u.firstName || 'User')} — $${(u.wallet?.totalEarned || 0).toFixed(2)}`;
  });
  await botInstance.sendMessage(
    chatId,
    `🏆 *Leaderboard*\n\n${lines.join('\n') || 'No data yet.'}`,
    { parse_mode: 'Markdown' }
  );
}

async function sendReferral(botInstance, chatId, user) {
  const botUsername = config.telegram.botUsername || 'YourBot';
  const code = user.referralCode || '—';
  const link = `https://t.me/${botUsername}?start=${code}`;
  const text =
    `👥 *Referral*\n\n` +
    `Code: \`${code}\`\n` +
    `Link: ${link}\n` +
    `Invited: ${user.referrals || 0}\n\n` +
    `Share your link — earn when friends join!`;
  await botInstance.sendMessage(chatId, text, { parse_mode: 'Markdown' });
}

function escapeMd(s) {
  return String(s || '').replace(/([_*`\[\]])/g, '\\$1');
}

function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString();
  } catch {
    return iso;
  }
}

function getBot() {
  return bot;
}

module.exports = { startBot, getBot };
