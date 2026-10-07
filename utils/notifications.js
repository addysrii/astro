const Notification = require('../models/Notification');
const User = require('../models/User');

let ioInstance = null;
const setSocketIO = (io) => {
  ioInstance = io;
};

const createNotification = async ({ recipient, sender, type, title, body, message, data = {} }) => {
  try {
    let sanitizedBody = body || message || '';
    if (typeof sanitizedBody === 'string' && sanitizedBody.includes('e2ee:v1:')) {
      if (sanitizedBody.startsWith('Replied to story:') || (title && title.includes('replied to your story'))) {
        sanitizedBody = 'Replied to your story';
      } else {
        sanitizedBody = 'Sent you a secure encrypted message';
      }
    }

    // 1. If this is a message notification from the same sender, delete/consolidate previous ones so only the newest notification exists
    if (type === 'message' && sender && recipient) {
      await Notification.deleteMany({
        recipient,
        sender,
        type: 'message'
      });
    }

    // Save newest notification to Database
    const notif = await Notification.create({
      recipient,
      sender,
      type,
      title,
      body: sanitizedBody
    });

    // 2. Emit real-time notification via Socket.io to recipient room immediately
    if (ioInstance && recipient) {
      try {
        const populatedNotif = await Notification.findById(notif._id)
          .populate('sender', 'name photos dob gender zodiacSign location');
        const emitPayload = populatedNotif || notif;
        ioInstance.to(recipient.toString()).emit('notification', emitPayload);
        ioInstance.to(recipient.toString()).emit('new_notification', emitPayload);
        console.log(`[Socket Notification] Emitted live notification to user room ${recipient}`);
      } catch (sErr) {
        console.error('[Socket Notification Error]:', sErr.message);
      }
    }

    // 3. Trigger Push Notification via Expo Push Service asynchronously (non-blocking)
    User.findById(recipient).then(user => {
      if (user && user.pushToken) {
        // Enforce user notification settings
        if (type === 'message' && user.notifMessages === false) {
          console.log(`[Push Service] User ${user.name} has disabled message notifications.`);
          return;
        }
        if (type === 'match' && user.notifMatches === false) {
          console.log(`[Push Service] User ${user.name} has disabled match notifications.`);
          return;
        }

        console.log(`[Push Service] Dispatching push notification to ${user.name}...`);
        const senderTag = sender ? `chat_${sender.toString()}` : undefined;
        let targetChannel = 'default';
        if (type === 'message') targetChannel = 'chat-messages';
        else if (type === 'match') targetChannel = 'cosmic-matches';
        else if (type === 'like' || type === 'superlike') targetChannel = 'likes-alerts';
        else if (type === 'marketing' || type === 'boost') targetChannel = 'marketing-campaigns';

        const targetScreen = (type === 'like' || type === 'superlike') ? 'Likes' : (type === 'message' || type === 'match' ? 'Chat' : 'Notifications');
        const message = {
          to: user.pushToken,
          sound: 'default',
          title,
          body: sanitizedBody,
          priority: 'high',
          channelId: targetChannel,
          categoryId: targetChannel,
          tag: senderTag,
          _displayInForeground: true,
          data: {
            ...data,
            type,
            screen: data.screen || targetScreen,
            senderId: sender ? sender.toString() : undefined,
            tag: senderTag,
            notificationId: notif._id.toString()
          }
        };

        fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: {
            'Accept': 'application/json',
            'Accept-encoding': 'gzip, deflate',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(message),
        })
          .then(r => r.json())
          .then(resJson => console.log('[Push Service] Response:', JSON.stringify(resJson)))
          .catch(err => console.error('[Push Service] Error dispatching push:', err.message));
      } else {
        console.log(`[Push Service] User ${recipient} has no active pushToken. In-app notification saved.`);
      }
    }).catch(uErr => console.error('[Push Service] User lookup error:', uErr.message));

    return notif;
  } catch (err) {
    console.error('[Push Service] Error creating notification:', err.message);
  }
};

module.exports = { createNotification, setSocketIO };
