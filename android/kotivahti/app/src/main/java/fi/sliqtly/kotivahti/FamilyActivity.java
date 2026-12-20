package fi.sliqtly.kotivahti;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.telecom.TelecomManager;
import android.telephony.SmsManager;
import android.text.InputType;
import android.text.format.DateFormat;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

/**
 * The child's family screen: the family's people as big cards; a card has
 * Call, ready phrases, a text box and the messages with that person. With
 * EDIT (from the parent's mode) the same screen adds, changes and removes
 * people instead.
 */
public class FamilyActivity extends Activity {
    static final String EDIT = "edit";
    static final String CHANGED = "fi.sliqtly.kotivahti.CHANGED";

    private static final int INK = Color.parseColor("#FFF8EF");
    private static final int CARD = Color.parseColor("#24507A");
    private static final int GREEN = Color.parseColor("#2E9E5B");
    private static final int ACCENT = Color.parseColor("#E4572E");
    private static final int[] COLORS = {
        Color.parseColor("#E4572E"), Color.parseColor("#2E9E5B"), Color.parseColor("#8E5EC7"),
        Color.parseColor("#D9A21B"), Color.parseColor("#2B8BC6"), Color.parseColor("#C2477A"),
    };
    private static final String[] PHRASES = {
        "Tule hakemaan minut", "Olen kotona", "Soita minulle", "Rakastan sinua", "Milloin tulet kotiin?",
    };

    private LinearLayout col;
    private String open; // the person shown, or null for the list
    private EditText box; // the message being written, kept over a redraw
    private ScrollView scroll;
    private LinearLayout bar;
    private LinearLayout top; // the person's header: back, name, call
    private String draft = "";
    private boolean edit;

    private final BroadcastReceiver changed = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            show();
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        edit = getIntent().getBooleanExtra(EDIT, false) && Parent.active(this);
        scroll = new ScrollView(this);
        col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setPadding(dp(20), dp(16), dp(20), dp(16));
        scroll.addView(col);
        // the buttons on top, the messages under them (oldest first, like a chat),
        // the writing row at the bottom: the window shrinks for the keyboard (adjustResize), so it stays above it
        bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(24), dp(12), dp(24), dp(14));
        bar.setBackgroundColor(Color.parseColor("#14263A"));
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        top = new LinearLayout(this);
        top.setOrientation(LinearLayout.VERTICAL);
        top.setPadding(dp(24), dp(14), dp(24), dp(12));
        root.addView(top, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        // when the keyboard opens the list gets shorter: keep the newest message in sight
        scroll.addOnLayoutChangeListener((v, l, t, r, bt, ol, ot, or, ob) -> {
            if (bar.getVisibility() == View.VISIBLE && bt - t != ob - ot) scroll.post(() -> scroll.fullScroll(View.FOCUS_DOWN));
        });
        setContentView(root);
    }

    @Override
    protected void onResume() {
        super.onResume();
        registerReceiver(changed, new IntentFilter(CHANGED), Context.RECEIVER_NOT_EXPORTED);
        show();
    }

    @Override
    protected void onPause() {
        super.onPause();
        unregisterReceiver(changed);
    }

    @Override
    public void onBackPressed() {
        if (open != null && !edit) {
            open = null;
            show();
        } else {
            finish();
        }
    }

    private void show() {
        if (box != null) draft = box.getText().toString();
        box = null;
        col.removeAllViews();
        bar.removeAllViews();
        bar.setVisibility(View.GONE);
        top.removeAllViews();
        top.setVisibility(View.GONE);
        scroll.setBackgroundColor(Color.TRANSPARENT);
        if (edit) editList();
        else if (open != null && Contacts.get(this, open) != null) person(Contacts.get(this, open));
        else list();
    }

    // --- the child's screens ---

    private void list() {
        open = null;
        col.addView(back("← Koti", true));
        List<Contacts.Contact> all = Contacts.all(this);
        if (all.isEmpty()) col.addView(text("Ei vielä ketään. Vanhempi lisää numerot vanhemman tilassa.", 20));
        for (int i = 0; i < all.size(); i++) {
            final Contacts.Contact k = all.get(i);
            LinearLayout card = row(COLORS[i % COLORS.length]);
            View fc = face(k, 76);
            if (k.unread > 0) {
                FrameLayout fr = new FrameLayout(this);
                fr.setLayoutParams(fc.getLayoutParams());
                fc.setLayoutParams(new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                fr.addView(fc);
                fr.addView(Badge.make(this, k.unread), Badge.params(this, 30));
                fc = fr;
            }
            card.addView(fc);
            TextView name = text(k.name + (k.unread > 0 ? "  (" + k.unread + " uutta)" : ""), 24);
            name.setGravity(Gravity.CENTER_VERTICAL);
            card.addView(name, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
            card.setOnClickListener(v -> {
                open = k.id;
                draft = "";
                show();
            });
            col.addView(card);
        }
    }

    private void person(final Contacts.Contact k) {
        Contacts.markRead(this, k.id);
        // a header row: back, the name, the call button, all small
        LinearLayout head = new LinearLayout(this);
        head.setGravity(Gravity.CENTER_VERTICAL);
        Button back = small("←", Color.TRANSPARENT, () -> { hideKeyboard(); open = null; show(); });
        head.addView(back, new LinearLayout.LayoutParams(dp(52), dp(44)));
        head.addView(face(k, 44));
        TextView name = text(k.name, 22);
        name.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        head.addView(name, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        if (k.call) head.addView(small("📞 Soita", GREEN, () -> call(k)), new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(44)));
        top.addView(head, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        top.setVisibility(View.VISIBLE);
        if (!k.sms) return;
        // the ready phrases, small, three a row, on top with the other buttons
        LinearLayout pr = null;
        for (int i = 0; i < PHRASES.length; i++) {
            if (i % 3 == 0) {
                pr = new LinearLayout(this);
                LinearLayout.LayoutParams rl = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(42));
                rl.setMargins(0, dp(10), 0, 0);
                top.addView(pr, rl);
            }
            final String ph = PHRASES[i];
            Button b = small(ph, CARD, () -> send(k, ph, false));
            b.setTextSize(14);
            b.setMaxLines(1);
            LinearLayout.LayoutParams bl = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1);
            bl.setMargins(dp(6), 0, dp(6), 0);
            pr.addView(b, bl);
        }

        // the messages under the buttons on a light ground, the oldest first and the newest just above the writing row
        scroll.setBackgroundColor(Color.parseColor("#E9EEF4"));
        List<Contacts.Message> msgs = Contacts.messages(this, k.id);
        for (int i = 0; i < msgs.size(); i++) col.addView(bubble(msgs.get(i)));
        box = new EditText(this);
        box.setText(draft);
        box.setHint("Kirjoita viesti");
        box.setTextSize(18);
        // a light, clear field like a phone's message box: white, rounded, dark text
        box.setTextColor(Color.parseColor("#111A24"));
        box.setHintTextColor(Color.parseColor("#7D8B99"));
        android.graphics.drawable.GradientDrawable fb = new android.graphics.drawable.GradientDrawable();
        fb.setColor(Color.WHITE);
        fb.setCornerRadius(dp(22));
        fb.setStroke(dp(2), Color.parseColor("#8FC1FF"));
        box.setBackground(fb);
        box.setPadding(dp(18), dp(10), dp(18), dp(10));
        box.setMinHeight(dp(48));
        box.setMaxLines(3);
        box.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        box.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEND);
        final Runnable go = () -> {
            String t = box.getText().toString().trim();
            if (!t.isEmpty()) {
                hideKeyboard();
                send(k, t, true);
            }
        };
        box.setOnEditorActionListener((v, action, e) -> {
            if (action == android.view.inputmethod.EditorInfo.IME_ACTION_SEND) {
                go.run();
                return true;
            }
            return false;
        });
        // ready phrases and emojis in popups, so the messages keep the room
        LinearLayout.LayoutParams elp = new LinearLayout.LayoutParams(dp(48), dp(44));
        elp.setMargins(dp(6), 0, dp(6), 0);
        bar.addView(small("😀", CARD, this::emojis), elp);
        bar.addView(box, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Button sendB = small("Lähetä", ACCENT, go);
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, dp(44));
        slp.setMargins(dp(8), 0, 0, 0);
        bar.addView(sendB, slp);
        // a way to put the keyboard away, as a child may not know the system's own
        Button kb = small("⌨✕", Color.TRANSPARENT, this::hideKeyboard);
        bar.addView(kb, new LinearLayout.LayoutParams(dp(52), dp(44)));
        bar.setVisibility(View.VISIBLE);
        scroll.post(() -> scroll.fullScroll(View.FOCUS_DOWN));
    }

    static final String[] EMOJIS = {
        "😀", "😂", "😊", "😍", "🥰", "😘", "😎", "🤩", "😴", "😢", "😮", "🤔",
        "👍", "👋", "👏", "🙏", "💪", "🤗", "❤️", "💛", "💙", "💚", "⭐", "🌟",
        "🏠", "🚗", "🚌", "🚋", "⚽", "🎮", "📚", "🎨", "🍕", "🍦", "🍪", "🍎",
        "🐶", "🐱", "🐰", "🦊", "🐻", "🐼", "🦁", "🐸", "🌈", "☀️", "❄️", "🎄"};

    /** a grid of emojis; one tap puts it into the message */
    private void emojis() {
        final AlertDialog[] dlg = new AlertDialog[1];
        android.widget.GridLayout g = new android.widget.GridLayout(this);
        g.setColumnCount(6);
        g.setPadding(dp(8), dp(8), dp(8), dp(8));
        for (final String e : EMOJIS) {
            TextView t = text(e, 30);
            t.setPadding(dp(8), dp(6), dp(8), dp(6));
            t.setOnClickListener(v -> {
                if (box != null) {
                    int at = Math.max(0, box.getSelectionStart());
                    box.getText().insert(at, e);
                }
                if (dlg[0] != null) dlg[0].dismiss();
            });
            g.addView(t);
        }
        ScrollView sv = new ScrollView(this);
        sv.addView(g);
        dlg[0] = new AlertDialog.Builder(this).setView(sv).setNegativeButton("Sulje", null).show();
    }

    /** the ready phrases; one tap sends (after the usual question) */
    private void phrases(final Contacts.Contact k) {
        hideKeyboard();
        new AlertDialog.Builder(this).setTitle("Valmiit viestit")
                .setItems(PHRASES, (d, which) -> send(k, PHRASES[which], false))
                .setNegativeButton("Sulje", null).show();
    }

    private void hideKeyboard() {
        View f = getCurrentFocus();
        android.view.inputmethod.InputMethodManager im = (android.view.inputmethod.InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (im != null) im.hideSoftInputFromWindow((f != null ? f : col).getWindowToken(), 0);
        if (f != null) f.clearFocus();
    }

    /** a smaller button for the message screen */
    private Button small(String label, int color, final Runnable r) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(15);
        b.setAllCaps(false);
        b.setTextColor(INK);
        b.setPadding(dp(10), 0, dp(10), 0);
        b.setMinHeight(0);
        b.setMinimumHeight(0);
        b.setBackground(rounded(color));
        b.setOnClickListener(v -> r.run());
        return b;
    }

    private void call(Contacts.Contact k) {
        if (checkSelfPermission(Manifest.permission.CALL_PHONE) != PackageManager.PERMISSION_GRANTED) {
            info("Soittaminen ei ole vielä käytössä tällä laitteella.");
            return;
        }
        try {
            TelecomManager tm = (TelecomManager) getSystemService(Context.TELECOM_SERVICE);
            tm.placeCall(Uri.fromParts("tel", k.number, null), new Bundle());
        } catch (Exception e) {
            info("Soitto ei onnistunut.");
        }
    }

    private void send(final Contacts.Contact k, final String text, final boolean typed) {
        if (checkSelfPermission(Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            info("Viestit eivät ole vielä käytössä tällä laitteella.");
            return;
        }
        new AlertDialog.Builder(this)
                .setTitle("Lähetä " + k.name + "?")
                .setMessage(text)
                .setPositiveButton("Lähetä", (d, w) -> {
                    try {
                        SmsManager sms = getSystemService(SmsManager.class);
                        long t = Contacts.addMessage(this, k.id, true, text);
                        ArrayList<String> parts = sms.divideMessage(text);
                        ArrayList<PendingIntent> sent = new ArrayList<>();
                        PendingIntent pi = PendingIntent.getBroadcast(this, (int) t,
                                new Intent(this, SmsSent.class).putExtra("id", k.id).putExtra("time", t),
                                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                        for (int i = 0; i < parts.size(); i++) sent.add(pi);
                        sms.sendMultipartTextMessage(k.number, null, parts, sent, null);
                        if (typed) {
                            draft = "";
                            if (box != null) box.setText("");
                        }
                    } catch (Exception e) {
                        info("Viesti ei lähtenyt.");
                    }
                    show();
                })
                .setNegativeButton("Peruuta", null)
                .show();
    }

    // --- the parent's editor ---

    private void editList() {
        draft = "";
        col.addView(back("← Vanhemman tila", true));
        col.addView(text("Perheen numerot", 30));
        col.addView(text("Lapsi voi soittaa ja lähettää viestin vain näihin numeroihin, ja vain näistä tulevat puhelut ja viestit näkyvät. Numerot tallentuvat vain tähän laitteeseen.", 16));
        for (final Contacts.Contact k : Contacts.all(this)) {
            String what = (k.call ? "puhelut" : "") + (k.call && k.sms ? " + " : "") + (k.sms ? "viestit" : "");
            col.addView(button(k.name + "  ·  " + k.number + "  ·  " + what, CARD, () -> form(k)));
        }
        col.addView(button("+ Lisää henkilö", GREEN, () -> form(new Contacts.Contact())));
    }

    private void form(final Contacts.Contact k) {
        LinearLayout f = new LinearLayout(this);
        f.setOrientation(LinearLayout.VERTICAL);
        f.setPadding(dp(16), dp(8), dp(16), 0);
        final EditText name = field("Nimi (esim. Äiti, Mummo)", k.name, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        final EditText number = field("Puhelinnumero", k.number, InputType.TYPE_CLASS_PHONE);
        final CheckBox call = new CheckBox(this);
        call.setText("Saa soittaa");
        call.setChecked(k.call);
        final CheckBox sms = new CheckBox(this);
        sms.setText("Saa lähettää viestejä");
        sms.setChecked(k.sms);
        final String[] chosen = {k.id == null ? "" : k.avatar};
        f.addView(name);
        f.addView(number);
        TextView pick = text("Kuva:", 16);
        pick.setGravity(Gravity.START);
        f.addView(pick);
        final android.widget.GridLayout faces = new android.widget.GridLayout(this);
        faces.setColumnCount(6);
        final List<View> cells = new ArrayList<>();
        for (int i = 0; i <= Avatars.KEYS.length; i++) {
            final String key = i < Avatars.KEYS.length ? Avatars.KEYS[i] : "";
            View cell;
            if (key.isEmpty()) {
                TextView t = text("Aa", 18);
                t.setTextColor(Color.DKGRAY);
                cell = t;
            } else {
                android.widget.ImageView iv = new android.widget.ImageView(this);
                iv.setImageDrawable(Avatars.of(key));
                iv.setContentDescription(Avatars.NAMES[i]);
                cell = iv;
            }
            cell.setPadding(dp(4), dp(4), dp(4), dp(4));
            android.widget.GridLayout.LayoutParams glp = new android.widget.GridLayout.LayoutParams();
            glp.width = dp(52);
            glp.height = dp(52);
            cell.setLayoutParams(glp);
            cell.setTag(key);
            cell.setOnClickListener(v -> {
                chosen[0] = key;
                for (View o : cells) o.setBackground(key.equals(o.getTag()) ? ring() : null);
            });
            cell.setBackground(key.equals(chosen[0]) ? ring() : null);
            cells.add(cell);
            faces.addView(cell);
        }
        f.addView(faces);
        f.addView(call);
        f.addView(sms);
        AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle(k.id == null ? "Uusi henkilö" : "Muokkaa")
                .setView(f)
                .setPositiveButton("Tallenna", (d, w) -> {
                    String n = name.getText().toString().trim();
                    String p = number.getText().toString().trim();
                    if (n.isEmpty() || Contacts.key(p).length() < 5) {
                        info("Nimi ja puhelinnumero tarvitaan.");
                        return;
                    }
                    k.name = n;
                    k.number = p;
                    k.call = call.isChecked();
                    k.sms = sms.isChecked();
                    // no face picked for a new person: one from the name
                    k.avatar = chosen[0].isEmpty() && k.id == null ? Avatars.guess(n) : chosen[0];
                    Contacts.put(this, k);
                    Policy.applyAsync(this, null); // calls and SMS on or off as the list needs
                    show();
                })
                .setNegativeButton("Peruuta", null);
        if (k.id != null) {
            b.setNeutralButton("Poista", (d, w) -> {
                Contacts.remove(this, k.id);
                Policy.applyAsync(this, null);
                show();
            });
        }
        b.show();
    }

    // --- views ---

    private View back(String label, final boolean leave) {
        Button b = button(label, Color.TRANSPARENT, () -> {
            if (leave) finish();
            else {
                open = null;
                show();
            }
        });
        b.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        return b;
    }

    private View bubble(Contacts.Message m) {
        TextView t = text(m.text + "\n" + (m.failed ? "⚠ ei lähtenyt · " : "")
                + DateFormat.format("d.M. HH:mm", new Date(m.time)), 20);
        t.setGravity(m.out ? Gravity.END : Gravity.START);
        t.setPadding(dp(16), dp(10), dp(16), dp(10));
        t.setBackground(rounded(m.out ? Color.parseColor("#1F7A50") : Color.WHITE));
        if (!m.out) t.setTextColor(Color.parseColor("#14202C"));
        t.setElevation(dp(2));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.gravity = m.out ? Gravity.END : Gravity.START;
        lp.setMargins(m.out ? dp(72) : 0, dp(12), m.out ? 0 : dp(72), 0);
        t.setLayoutParams(lp);
        return t;
    }

    private LinearLayout row(int color) {
        LinearLayout r = new LinearLayout(this);
        r.setGravity(Gravity.CENTER_VERTICAL);
        r.setPadding(dp(16), dp(16), dp(16), dp(16));
        r.setBackground(rounded(color));
        LinearLayout.LayoutParams lp = wide(dp(84));
        lp.setMargins(0, dp(12), 0, 0);
        r.setLayoutParams(lp);
        return r;
    }

    /** the contact's drawn face, or its first letter */
    private View face(Contacts.Contact k, int size) {
        View v;
        if (k.avatar != null && !k.avatar.isEmpty()) {
            android.widget.ImageView iv = new android.widget.ImageView(this);
            iv.setImageDrawable(Avatars.of(k.avatar));
            v = iv;
        } else {
            v = badge(k.name, CARD);
        }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(size), dp(size));
        lp.setMargins(0, 0, dp(14), 0);
        v.setLayoutParams(lp);
        return v;
    }

    private GradientDrawable ring() {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setStroke(dp(3), ACCENT);
        return g;
    }

    private TextView badge(String name, int color) {
        TextView t = text(name.isEmpty() ? "?" : name.substring(0, 1).toUpperCase(), 34);
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setColor(color);
        t.setBackground(g);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(76), dp(76));
        lp.setMargins(0, 0, dp(18), 0);
        t.setLayoutParams(lp);
        return t;
    }

    private EditText field(String hint, String value, int type) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setInputType(type);
        if (value != null) e.setText(value);
        return e;
    }

    private TextView text(String s, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextColor(INK);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        t.setPadding(0, dp(6), 0, dp(6));
        return t;
    }

    private Button button(String label, int color, final Runnable r) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(18);
        b.setAllCaps(false);
        b.setTextColor(INK);
        b.setBackground(rounded(color));
        LinearLayout.LayoutParams lp = wide(dp(56));
        lp.setMargins(0, dp(12), 0, 0);
        b.setLayoutParams(lp);
        b.setOnClickListener(v -> r.run());
        return b;
    }

    private LinearLayout.LayoutParams wide(int h) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, h);
        lp.setMargins(0, dp(12), 0, 0);
        return lp;
    }

    private GradientDrawable rounded(int color) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(24));
        return g;
    }

    private void info(String msg) {
        new AlertDialog.Builder(this).setMessage(msg).setPositiveButton("OK", null).show();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
