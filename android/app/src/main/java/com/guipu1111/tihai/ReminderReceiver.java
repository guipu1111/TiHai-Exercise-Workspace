package com.guipu1111.tihai;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Log;

/** Shows a reminder notification when an AlarmManager alarm fires. */
public class ReminderReceiver extends BroadcastReceiver {
    private static final String TAG = "TiHaiReminders";
    public static final String CHANNEL_ID = "tihai_reminders";
    private static final int TEST_NOTIFY_ID = 9001;

    @Override
    public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra(ReminderScheduler.EXTRA_ID);
        String text = intent.getStringExtra(ReminderScheduler.EXTRA_TEXT);
        String type = intent.getStringExtra(ReminderScheduler.EXTRA_TYPE);
        boolean once = intent.getBooleanExtra(ReminderScheduler.EXTRA_ONCE, false);
        if (text == null || text.trim().isEmpty()) text = "该学习了，打开题海做几道题吧。";
        Log.i(TAG, "alarm fired id=" + id + " once=" + once);
        post(context, id == null ? "reminder" : id, "题海提醒", text, type == null ? "custom" : type, false);
        if (once && id != null) {
            ReminderScheduler.disableOnce(context, id);
        }
        // Recompute the next weekly occurrence for every enabled reminder.
        ReminderScheduler.scheduleAll(context);
    }

    public static void postTest(Context context) {
        post(context, "test", "题海提醒（测试）", "通知链路正常；到点会像这样提醒你。", "custom", true);
    }

    public static void post(Context context, String id, String title, String text, String type, boolean test) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 33
                && context.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "POST_NOTIFICATIONS not granted; notification skipped");
            return;
        }
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "题海提醒", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription("每日打卡、错题复习和计划提醒");
            nm.createNotificationChannel(channel);
        }

        Intent open = new Intent(context, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        open.putExtra("open_view", "reminders");
        PendingIntent pi = PendingIntent.getActivity(
                context, test ? 9500 : 9501, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(context, CHANNEL_ID)
                : new Notification.Builder(context);
        builder.setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setContentIntent(pi);
        if (Build.VERSION.SDK_INT >= 21) builder.setCategory(Notification.CATEGORY_REMINDER);
        if (test) {
            nm.notify(TEST_NOTIFY_ID, builder.build());
        } else {
            int notifyId = 20000 + Math.abs((id == null ? "reminder" : id).hashCode()) % 70000;
            nm.notify(notifyId, builder.build());
        }
    }
}
