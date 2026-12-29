import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import * as api from "./src/api";

const T = {
  bg: "#0d0d0d", surface: "#161616", surface2: "#1d1d1d", border: "#262626",
  fg: "#f2f2f2", muted: "#9a9a9a", accent: "#6366f1",
  ok: "#34d399", bad: "#f87171", warn: "#fbbf24",
};

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: T.bg },
  screen: { flex: 1, paddingHorizontal: 16, paddingTop: 14 },
  grow: { flex: 1 },
  h1: { color: T.fg, fontSize: 15, fontWeight: "700", marginBottom: 10 },
  card: { backgroundColor: T.surface, borderWidth: 1, borderColor: T.border, borderRadius: 12, padding: 12, marginBottom: 10 },
  row: { flexDirection: "row", gap: 8 },
  rowSplit: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  input: { backgroundColor: T.surface2, borderWidth: 1, borderColor: T.border, borderRadius: 10, color: T.fg, fontSize: 14, paddingVertical: 10, paddingHorizontal: 12, marginBottom: 8 },
  btn: { backgroundColor: T.accent, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, alignItems: "center" },
  btnGhost: { backgroundColor: T.surface2, borderWidth: 1, borderColor: T.border, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, alignItems: "center" },
  btnText: { color: T.fg, fontSize: 14, fontWeight: "600" },
  err: { color: T.bad, fontSize: 13, marginBottom: 8 },
  muted: { color: T.muted, fontSize: 13, marginTop: 2 },
  fg: { color: T.fg, fontSize: 14 },
  fg2: { color: T.fg, fontSize: 14, fontWeight: "600" },
  agentName: { color: T.fg, fontSize: 15, fontWeight: "700" },
  pill: { fontSize: 12, fontWeight: "700" },
  bubbleUser: { alignSelf: "flex-end", backgroundColor: T.surface2, borderWidth: 1, borderColor: T.border, borderRadius: 12, padding: 10, marginVertical: 4, maxWidth: "80%" },
  bubbleAgent: { alignSelf: "flex-start", borderLeftWidth: 2, borderLeftColor: T.accent, paddingLeft: 8, marginVertical: 4, maxWidth: "85%" },
  approval: { backgroundColor: "#1c1710", borderWidth: 1, borderColor: T.warn, borderRadius: 12, padding: 10, marginVertical: 4 },
  warnText: { color: T.warn, fontSize: 12, fontWeight: "700", marginBottom: 4 },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingTop: 8, paddingBottom: 4 },
  tabbar: { flexDirection: "row", borderTopWidth: 1, borderTopColor: T.border, backgroundColor: T.surface },
  tab: { flex: 1, alignItems: "center", paddingVertical: 12 },
  tabText: { color: T.muted, fontSize: 13 },
  tabTextActive: { color: T.accent, fontWeight: "700" },
});

function fmtTime(ts) {
  if (!ts) return "—";
  return new Date(ts).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function Setup({ onDone, setErr }) {
  const [base, setBase] = useState("");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (fn) => {
    setErr(""); setBusy(true);
    try {
      if (!base.trim()) throw new Error("server URL required");
      await fn();
      onDone();
    } catch (e) { setErr(String(e.message || e)); } finally { setBusy(false); }
  };
  return (
    <ScrollView style={s.grow} contentContainerStyle={{ paddingBottom: 24 }}>
      <Text style={s.h1}>Connect to Sentinel</Text>
      <TextInput style={s.input} placeholder="Server URL (https://…)" placeholderTextColor={T.muted} autoCapitalize="none" autoCorrect={false} keyboardType="url" value={base} onChangeText={setBase} />
      <TextInput style={s.input} placeholder="Email" placeholderTextColor={T.muted} autoCapitalize="none" keyboardType="email-address" value={email} onChangeText={setEmail} />
      <TextInput style={s.input} placeholder="Password" placeholderTextColor={T.muted} secureTextEntry value={pw} onChangeText={setPw} />
      <TouchableOpacity style={s.btn} disabled={busy} onPress={() => go(() => api.login(base, email, pw))}>
        <Text style={s.btnText}>{busy ? "Working…" : "Sign in"}</Text>
      </TouchableOpacity>
      <TouchableOpacity style={[s.btnGhost, { marginTop: 8 }]} disabled={busy} onPress={() => go(() => api.register(base, email, pw))}>
        <Text style={s.btnText}>Register</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

function Agents({ onOpen, setErr }) {
  const [list, setList] = useState([]);
  const [name, setName] = useState("");
  const [job, setJob] = useState("");
  const load = useCallback(async () => {
    try { setList((await api.agents()).agents || []); } catch (e) { setErr(String(e.message || e)); }
  }, [setErr]);
  useEffect(() => { load(); }, [load]);
  const create = async () => {
    if (!name.trim()) return;
    try { await api.createAgent(name.trim(), job.trim()); setName(""); setJob(""); await load(); }
    catch (e) { setErr(String(e.message || e)); }
  };
  return (
    <ScrollView style={s.grow} contentContainerStyle={{ paddingBottom: 24 }}>
      <Text style={s.h1}>Agents</Text>
      {list.map((a) => (
        <TouchableOpacity key={a.id} style={s.card} onPress={() => onOpen(a)}>
          <Text style={s.agentName}>{a.name}</Text>
          {a.job ? <Text style={s.muted}>{a.job}</Text> : null}
        </TouchableOpacity>
      ))}
      {list.length === 0 && <Text style={s.muted}>No agents yet — create one below.</Text>}
      <View style={s.card}>
        <Text style={[s.muted, { marginBottom: 8 }]}>New agent</Text>
        <TextInput style={s.input} placeholder="Name" placeholderTextColor={T.muted} value={name} onChangeText={setName} />
        <TextInput style={s.input} placeholder="Job (what it does)" placeholderTextColor={T.muted} value={job} onChangeText={setJob} />
        <TouchableOpacity style={s.btn} onPress={create}>
          <Text style={s.btnText}>Create</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

function Chat({ agent, setErr }) {
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const scRef = useRef(null);
  const load = useCallback(async () => {
    try { setMsgs((await api.messages(agent.id)).messages || []); }
    catch (e) { setErr(String(e.message || e)); }
  }, [agent.id, setErr]);
  useEffect(() => {
    load();
    const iv = setInterval(load, 5000);
    return () => clearInterval(iv);
  }, [load]);
  const send = async () => {
    const m = text.trim();
    if (!m || busy) return;
    setText(""); setBusy(true);
    setMsgs((prev) => [...prev, { id: "tmp" + Date.now(), role: "user", content: m, cards: [], created_at: Date.now() }]);
    try { await api.chat(agent.id, m); } catch (e) { setErr(String(e.message || e)); }
    await load(); setBusy(false);
  };
  const decide = async (id, decision) => {
    try { await api.approve(id, decision); await load(); }
    catch (e) { setErr(String(e.message || e)); }
  };
  return (
    <KeyboardAvoidingView style={s.grow} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={90}>
      <Text style={s.h1}>{agent.name}</Text>
      <ScrollView ref={scRef} style={s.grow} onContentSizeChange={() => scRef.current && scRef.current.scrollToEnd({ animated: true })}>
        {msgs.map((m) => (
          <View key={m.id}>
            {m.role === "user"
              ? <View style={s.bubbleUser}><Text style={s.fg}>{m.content}</Text></View>
              : <View style={s.bubbleAgent}><Text style={s.fg}>{m.content}</Text></View>}
            {(m.cards || []).filter((c) => c.type === "approval" && c.approvalId).map((c, i) => (
              <View key={m.id + ":" + i} style={s.approval}>
                <Text style={s.warnText}>Approval needed · {c.op}</Text>
                <Text style={s.fg}>{c.summary}</Text>
                <View style={s.row}>
                  <TouchableOpacity style={[s.btnGhost, { flex: 1 }]} onPress={() => decide(c.approvalId, "allow_once")}>
                    <Text style={s.btnText}>Allow once</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.btnGhost, { flex: 1 }]} onPress={() => decide(c.approvalId, "always")}>
                    <Text style={s.btnText}>Always allow</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={[s.btnGhost, { flex: 1 }]} onPress={() => decide(c.approvalId, "deny")}>
                    <Text style={[s.btnText, { color: T.bad }]}>Deny</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
        ))}
        {msgs.length === 0 && <Text style={s.muted}>No messages yet.</Text>}
      </ScrollView>
      <View style={s.composer}>
        <TextInput style={[s.input, { flex: 1, marginBottom: 0 }]} placeholder="Message…" placeholderTextColor={T.muted} value={text} onChangeText={setText} multiline />
        <TouchableOpacity style={s.btn} onPress={send} disabled={busy}>
          <Text style={s.btnText}>{busy ? "…" : "Send"}</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

function Routines({ setErr }) {
  const [list, setList] = useState([]);
  const load = useCallback(async () => {
    try { setList((await api.routines()).routines || []); } catch (e) { setErr(String(e.message || e)); }
  }, [setErr]);
  useEffect(() => { load(); }, [load]);
  const toggle = async (r) => {
    try { await api.toggleRoutine(r.id, !r.enabled); await load(); }
    catch (e) { setErr(String(e.message || e)); }
  };
  return (
    <ScrollView style={s.grow} contentContainerStyle={{ paddingBottom: 24 }}>
      <Text style={s.h1}>Routines</Text>
      {list.map((r) => (
        <TouchableOpacity key={r.id} style={s.card} onPress={() => toggle(r)}>
          <View style={s.rowSplit}>
            <Text style={s.agentName}>{r.name}</Text>
            <Text style={[s.pill, { color: r.enabled ? T.ok : T.bad }]}>{r.enabled ? "on" : "off"}</Text>
          </View>
          <Text style={s.muted}>{String(r.prompt || "").slice(0, 60)}</Text>
          <Text style={s.muted}>next: {fmtTime(r.next_fire_at)}</Text>
        </TouchableOpacity>
      ))}
      {list.length === 0 && <Text style={s.muted}>No routines yet.</Text>}
    </ScrollView>
  );
}

function More({ setErr, onSignOut }) {
  const [runList, setRunList] = useState([]);
  const [items, setItems] = useState([]);
  useEffect(() => {
    (async () => {
      try {
        const [r, v] = await Promise.all([api.runs(), api.vault()]);
        setRunList(r.runs || []); setItems(v.items || []);
      } catch (e) { setErr(String(e.message || e)); }
    })();
  }, [setErr]);
  const statusColor = { success: T.ok, failed: T.bad, running: T.warn };
  return (
    <ScrollView style={s.grow} contentContainerStyle={{ paddingBottom: 24 }}>
      <Text style={s.h1}>Runs</Text>
      {runList.slice(0, 30).map((r) => (
        <View key={r.id} style={s.card}>
          <View style={s.rowSplit}>
            <Text style={s.fg2}>{r.trigger}</Text>
            <Text style={{ color: statusColor[r.status] || T.muted, fontSize: 13, fontWeight: "700" }}>{r.status}</Text>
          </View>
          <Text style={s.muted}>{String(r.result || r.error || "").slice(0, 100)}</Text>
        </View>
      ))}
      {runList.length === 0 && <Text style={s.muted}>No runs yet.</Text>}
      <Text style={s.h1}>Vault</Text>
      {items.map((it) => (
        <View key={it.id} style={s.card}>
          <Text style={s.fg2}>{it.label}</Text>
          <Text style={s.muted}>{it.kind}</Text>
        </View>
      ))}
      {items.length === 0 && <Text style={s.muted}>Vault is empty.</Text>}
      <TouchableOpacity style={[s.btnGhost, { marginTop: 8 }]} onPress={onSignOut}>
        <Text style={[s.btnText, { color: T.bad }]}>Sign out</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

export default function App() {
  const [cookie, setCookie] = useState(api.getCookie());
  const [screen, setScreen] = useState("agents");
  const [agent, setAgent] = useState(null);
  const [err, setErr] = useState("");
  const view = cookie ? screen : "setup";
  const tabs = ["agents", "chat", "routines", "more", "setup"];
  return (
    <View style={s.root}>
      <StatusBar style="light" />
      <View style={s.screen}>
        {err ? <Text style={s.err}>{err}</Text> : null}
        {view === "setup" && (
          <Setup onDone={() => { setCookie(api.getCookie()); setErr(""); setScreen("agents"); }} setErr={setErr} />
        )}
        {view === "agents" && <Agents onOpen={(a) => { setAgent(a); setScreen("chat"); }} setErr={setErr} />}
        {view === "chat" && (agent
          ? <Chat key={agent.id} agent={agent} setErr={setErr} />
          : <Text style={s.muted}>Pick an agent first.</Text>)}
        {view === "routines" && <Routines setErr={setErr} />}
        {view === "more" && (
          <More setErr={setErr} onSignOut={() => { api.setCookie(""); setCookie(""); setErr(""); setScreen("setup"); }} />
        )}
      </View>
      {cookie ? (
        <View style={s.tabbar}>
          {tabs.map((t) => (
            <TouchableOpacity key={t} style={s.tab} onPress={() => { setErr(""); setScreen(t); }}>
              <Text style={[s.tabText, view === t && s.tabTextActive]}>{t.charAt(0).toUpperCase() + t.slice(1)}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
    </View>
  );
}
