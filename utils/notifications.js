const Notification = require('../models/Notification');
const User = require('../models/User');

const createNotification = async ({ recipient, sender, type, title, body, data = {} }) => {
  try {
    // 1. Save to Database
    const notif = await Notification.create({
      recipient,
      sender,
      type,
      title,
      body
    });

    // 2. Trigger Push Notification via Expo Push Service
    const user = await User.findById(recipient);
    if (user && user.pushToken) {
      console.log(`[Push Service] Dispatching push notification to ${user.name}...`);
      const message = {
        to: user.pushToken,
        sound: 'default',
        title,
        body,
        data: { ...data, notificationId: notif._id.toString() }
      };

      const response = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Accept-encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(message),
      });

      const resJson = await response.json();
      console.log('[Push Service] Response:', JSON.stringify(resJson));
    } else {
      console.log(`[Push Service] User ${recipient} has no active pushToken. Only saving in-app notification.`);
    }
    return notif;
  } catch (err) {
    console.error('[Push Service] Error dispatching notification:', err.message);
  }
};

module.exports = { createNotification };
