package fi.sliqtly.kotivahti;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * The family's numbers the child may call or text (mother, father, aunt,
 * grandma...). Typed in the parent's mode and kept only on this device;
 * never in the repository or any server. Messages with them are kept here
 * too: the device's own messages app stays hidden.
 */
final class Contacts {
    static final int MAX_MESSAGES = 100;

    static final class Contact {
        String id;
        String name;
        String number;
        boolean call = true;
        boolean sms = true;
        int unread;
        /** the drawn face (Avatars.KEYS), "" for the first letter */
        String avatar = "";
    }

    static final class Message {
        long time;
        boolean out;
        boolean failed;
        String text;
    }

    private Contacts() {}

    static List<Contact> all(Context c) {
        List<Contact> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(Policy.prefs(c).getString("contacts", "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                Contact k = new Contact();
                k.id = o.getString("id");
                k.name = o.optString("name");
                k.number = o.optString("number");
                k.call = o.optBoolean("call", true);
                k.sms = o.optBoolean("sms", true);
                k.unread = o.optInt("unread", 0);
                k.avatar = o.has("avatar") ? o.optString("avatar") : Avatars.guess(k.name);
                out.add(k);
            }
        } catch (JSONException e) {
            // empty list
        }
        return out;
    }

    static synchronized void save(Context c, List<Contact> list) {
        JSONArray a = new JSONArray();
        try {
            for (Contact k : list) {
                a.put(new JSONObject().put("id", k.id).put("name", k.name).put("number", k.number)
                        .put("call", k.call).put("sms", k.sms).put("unread", k.unread)
                        .put("avatar", k.avatar == null ? "" : k.avatar));
            }
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        Policy.prefs(c).edit().putString("contacts", a.toString()).commit();
    }

    static Contact get(Context c, String id) {
        for (Contact k : all(c)) if (k.id.equals(id)) return k;
        return null;
    }

    static synchronized void put(Context c, Contact k) {
        List<Contact> list = all(c);
        if (k.id == null) {
            k.id = UUID.randomUUID().toString();
            list.add(k);
        } else {
            for (int i = 0; i < list.size(); i++) if (list.get(i).id.equals(k.id)) list.set(i, k);
        }
        save(c, list);
    }

    static synchronized void remove(Context c, String id) {
        List<Contact> list = all(c);
        for (int i = list.size() - 1; i >= 0; i--) if (list.get(i).id.equals(id)) list.remove(i);
        save(c, list);
        Policy.prefs(c).edit().remove("msg_" + id).commit();
    }

    static boolean anyCall(Context c) {
        for (Contact k : all(c)) if (k.call) return true;
        return false;
    }

    static boolean anySms(Context c) {
        for (Contact k : all(c)) if (k.sms) return true;
        return false;
    }

    static int unread(Context c) {
        int n = 0;
        for (Contact k : all(c)) n += k.unread;
        return n;
    }

    /** the same number written differently (040 123..., +358 40 123...): the last 9 digits */
    static String key(String number) {
        if (number == null) return "";
        String d = number.replaceAll("[^0-9]", "");
        return d.length() > 9 ? d.substring(d.length() - 9) : d;
    }

    static Contact byNumber(Context c, String number) {
        String k = key(number);
        if (k.length() < 5) return null;
        for (Contact x : all(c)) if (key(x.number).equals(k)) return x;
        return null;
    }

    static List<Message> messages(Context c, String id) {
        List<Message> out = new ArrayList<>();
        try {
            JSONArray a = new JSONArray(Policy.prefs(c).getString("msg_" + id, "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                Message m = new Message();
                m.time = o.getLong("t");
                m.out = o.getBoolean("out");
                m.text = o.getString("text");
                m.failed = o.optBoolean("failed", false);
                out.add(m);
            }
        } catch (JSONException e) {
            // none
        }
        return out;
    }

    /** @return the message's time, which names it for markFailed */
    static synchronized long addMessage(Context c, String id, boolean out, String text) {
        long now = System.currentTimeMillis();
        try {
            JSONArray a = new JSONArray(Policy.prefs(c).getString("msg_" + id, "[]"));
            a.put(new JSONObject().put("t", now).put("out", out).put("text", text));
            JSONArray kept = new JSONArray();
            for (int i = Math.max(0, a.length() - MAX_MESSAGES); i < a.length(); i++) kept.put(a.get(i));
            Policy.prefs(c).edit().putString("msg_" + id, kept.toString()).commit();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        if (!out) {
            List<Contact> list = all(c);
            for (Contact k : list) if (k.id.equals(id)) k.unread++;
            save(c, list);
        }
        return now;
    }

    static synchronized void markFailed(Context c, String id, long time) {
        if (id == null) return;
        try {
            JSONArray a = new JSONArray(Policy.prefs(c).getString("msg_" + id, "[]"));
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                if (o.getLong("t") == time && o.getBoolean("out")) o.put("failed", true);
            }
            Policy.prefs(c).edit().putString("msg_" + id, a.toString()).commit();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    static synchronized void markRead(Context c, String id) {
        List<Contact> list = all(c);
        for (Contact k : list) if (k.id.equals(id)) k.unread = 0;
        save(c, list);
    }
}
