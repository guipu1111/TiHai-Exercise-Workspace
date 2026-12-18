package com.guipu1111.tihai;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * Schedules user-configured reminders with AlarmManager. Reminders are stored as
 * a JSON array in SharedPreferences so the web UI can read/write them through
 * the JS bridge. Each reminder can be weekly (selected weekdays) or one-shot.
 */
public final class ReminderScheduler {
    private static final String TAG = "TiHaiReminders";
    public static final String PREFS = "tihai_reminders";
    public static final String KEY = "reminders_v1";
    public static final String EXTRA_ID = "reminder_id";
    public static final String EXTRA_TEXT = "reminder_text";
    public static final String EXTRA_TYPE = "reminder_type";
    public static final String EXTRA_ONCE = "reminder_once";

    private ReminderScheduler() {}

    public static String getJson(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        return prefs.getString(KEY, "[]");
    }

    public static void saveJson(Context context, String json) {
        if (json == null || json.trim().isEmpty()) json = "[]";
        // Parse before overwriting so a bad payload cannot wipe the schedule.
        try {
            new JSONArray(json);
        } catch (Exception e) {
            Log.e(TAG, "saveJson rejected invalid JSON", e);
            return;
        }
        String old = getJson(context);
        cancelJson(context, old);
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY, json).apply();
        scheduleAll(context);
    }

    public static void scheduleAll(Context context) {
        String json = getJson(context);
        cancelJson(context, json);
        try {
            JSONArray arr = new JSONArray(json);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null || !item.optBoolean("enabled", true)) continue;
                long trigger = nextTrigger(item);
                if (trigger <= 0) {
                    Log.i(TAG, "skip reminder " + item.optString("id") + " (no future trigger)");
                    continue;
                }
                scheduleOne(context, item, trigger);
            }
        } catch (Exception e) {
            Log.e(TAG, "scheduleAll failed", e);
        }
    }

    private static void cancelJson(Context context, String json) {
        if (json == null || json.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray(json);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item != null) cancelOne(context, item.optString("id"));
            }
        } catch (Exception ignored) {
        }
    }

    private static void cancelOne(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = PendingIntent.getBroadcast(
                context,
                requestCode(id),
                baseIntent(context, id, "", "", false),
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (pi != null) {
            am.cancel(pi);
            pi.cancel();
        }
    }

    private static void scheduleOne(Context context, JSONObject item, long trigger) {
        String id = item.optString("id");
        if (id.isEmpty()) return;
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        boolean once = "once".equals(item.optString("repeat", "weekly"));
        PendingIntent pi = PendingIntent.getBroadcast(
                context,
                requestCode(id),
                baseIntent(context, id, item.optString("text", "该学习了"), item.optString("type", "custom"), once),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        try {
            if (Build.VERSION.SDK_INT >= 31 && am.canScheduleExactAlarms()) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
            } else if (Build.VERSION.SDK_INT >= 23) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
            } else {
                am.set(AlarmManager.RTC_WAKEUP, trigger, pi);
            }
            Log.i(TAG, "scheduled " + id + " at " + new java.util.Date(trigger));
        } catch (SecurityException e) {
            Log.e(TAG, "exact alarm denied, fallback", e);
            try {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pi);
            } catch (Exception ignored) {
            }
        }
    }

    private static Intent baseIntent(Context context, String id, String text, String type, boolean once) {
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.setAction("com.guipu1111.tihai.REMINDER");
        intent.putExtra(EXTRA_ID, id);
        intent.putExtra(EXTRA_TEXT, text);
        intent.putExtra(EXTRA_TYPE, type);
        intent.putExtra(EXTRA_ONCE, once);
        return intent;
    }

    private static int requestCode(String id) {
        return 10000 + ((id == null ? 0 : id.hashCode()) & 0x7fffffff) % 90000;
    }

    /** Next trigger time in millis, or 0 when there is no future occurrence. */
    public static long nextTrigger(JSONObject item) {
        try {
            String time = item.optString("time", "20:00");
            String[] hm = time.split(":");
            int hour = Integer.parseInt(hm[0]);
            int minute = hm.length > 1 ? Integer.parseInt(hm[1]) : 0;
            if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return 0;

            Calendar now = Calendar.getInstance();
            String repeat = item.optString("repeat", "weekly");
            if ("once".equals(repeat)) {
                String date = item.optString("date", "");
                if (date.isEmpty()) return 0;
                SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
                fmt.setLenient(false);
                Calendar c = Calendar.getInstance();
                c.setTime(fmt.parse(date));
                c.set(Calendar.HOUR_OF_DAY, hour);
                c.set(Calendar.MINUTE, minute);
                c.set(Calendar.SECOND, 0);
                c.set(Calendar.MILLISECOND, 0);
                return c.getTimeInMillis() > now.getTimeInMillis() + 500 ? c.getTimeInMillis() : 0;
            }

            Set<Integer> days = new HashSet<>();
            JSONArray arr = item.optJSONArray("days");
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) days.add(arr.optInt(i));
            }
            if (days.isEmpty()) return 0;

            Calendar base = Calendar.getInstance();
            base.set(Calendar.HOUR_OF_DAY, hour);
            base.set(Calendar.MINUTE, minute);
            base.set(Calendar.SECOND, 0);
            base.set(Calendar.MILLISECOND, 0);
            for (int offset = 0; offset <= 7; offset++) {
                Calendar c = (Calendar) base.clone();
                c.add(Calendar.DAY_OF_YEAR, offset);
                int dow = c.get(Calendar.DAY_OF_WEEK);
                int isoDay = dow == Calendar.SUNDAY ? 7 : dow - 1;
                if (days.contains(isoDay) && c.getTimeInMillis() > now.getTimeInMillis() + 500) {
                    return c.getTimeInMillis();
                }
            }
        } catch (Exception e) {
            Log.e(TAG, "nextTrigger failed", e);
        }
        return 0;
    }

    /** After a one-shot reminder fires, turn it off in storage so UI stays truthful. */
    public static void disableOnce(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        try {
            JSONArray arr = new JSONArray(getJson(context));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item != null && id.equals(item.optString("id"))) {
                    item.put("enabled", false);
                }
            }
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            prefs.edit().putString(KEY, arr.toString()).apply();
        } catch (Exception e) {
            Log.e(TAG, "disableOnce failed", e);
        }
    }
}
