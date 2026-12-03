const $ = (id) => document.getElementById(id);
const mode = new URLSearchParams(location.search).get("mode") || "offline";
const show = (id, v = true) => $(id).classList.toggle("hidden", !v);
const err = (t) => { $("err").textContent = t || ""; };
let timer;
(async () => {
  const st = await window.panel.state();
  $("url").value = st.serverUrl; $("auto").checked = st.autostart; $("disp").checked = st.customerDisplay;
  if (mode === "setup") {
    $("title").textContent = "Первый запуск";
    $("lead").textContent = "Укажите адрес сервера ХЛЕБНО OS и задайте PIN выхода (4–8 цифр). Без PIN нельзя будет закрыть программу или открыть настройки.";
    show("f-url"); show("f-pin"); show("f-opts"); $("pin-l").textContent = "Новый PIN выхода";
    $("ok").onclick = async () => { const r = await window.panel.setup({ serverUrl: $("url").value, pin: $("pin").value }); if (r && r.error) err(r.error); };
  } else if (mode === "exit") {
    $("title").textContent = "Выход из кассы"; $("lead").textContent = "Введите PIN выхода. Несохранённых чеков это не коснётся: очередь хранится на диске.";
    show("f-pin"); show("cancel"); $("ok").textContent = "Выйти";
    $("ok").onclick = async () => { const r = await window.panel.exit($("pin").value); if (r && r.error) err(r.error); };
  } else if (mode === "settings") {
    $("title").textContent = "Настройки кассы"; $("lead").textContent = "Для изменений нужен PIN выхода.";
    show("f-url"); show("f-opts"); show("f-pin"); show("cancel"); $("ok").textContent = "Сохранить";
    $("ok").onclick = async () => { const r = await window.panel.save({ pin: $("pin").value, serverUrl: $("url").value, autostart: $("auto").checked, customerDisplay: $("disp").checked }); if (r && r.error) err(r.error); };
  } else {
    $("title").textContent = "Нет связи с сервером";
    $("lead").textContent = "Касса ещё не открывалась на этом компьютере без связи, поэтому показать её нечем. Подключите интернет — касса откроется сама. Чеки, пробитые ранее, не потеряны: они лежат в очереди на диске.";
    $("ok").textContent = "Повторить"; $("ok").onclick = () => window.panel.retry();
    window.panel.onStatus((t) => err(t || ""));
    timer = setInterval(() => window.panel.retry(), 8000);
  }
  $("cancel").onclick = () => window.panel.cancel();
  $("pin").addEventListener("keydown", (e) => { if (e.key === "Enter") $("ok").click(); });
})();
