const $ = (id) => document.getElementById(id);
const mode = new URLSearchParams(location.search).get("mode") || "offline";
const show = (id, v = true) => $(id).classList.toggle("hidden", !v);
const err = (t) => { $("err").textContent = t || ""; };
let timer;
const busy = (b) => { $("ok").disabled = b; };

(async () => {
  const st = await window.panel.state();
  $("url").value = st.serverUrl; $("auto").checked = st.autostart; $("disp").checked = st.customerDisplay;
  const srv = () => { $("srv").textContent = `Сервер: ${st.serverUrl}`; show("srv"); };

  if (mode === "setup") {
    $("title").textContent = "Первый запуск";
    $("lead").textContent = "Укажите адрес сервера ХЛЕБНО OS и задайте PIN выхода (4–8 цифр). Адрес будет проверен. Без PIN нельзя будет закрыть программу или открыть настройки. Дальше потребуется код привязки кассы из кабинета.";
    show("f-url"); show("f-pin"); show("f-opts"); $("pin-l").textContent = "Новый PIN выхода";
    $("ok").onclick = async () => {
      err(""); busy(true); $("ok").textContent = "Проверяем адрес…";
      const r = await window.panel.setup({ serverUrl: $("url").value, pin: $("pin").value, autostart: $("auto").checked, customerDisplay: $("disp").checked });
      busy(false); $("ok").textContent = "Продолжить";
      if (r && r.error) err(r.error);
    };
    $("ok").textContent = "Продолжить";
  } else if (mode === "pair") {
    $("title").textContent = "Привязка кассы";
    $("lead").textContent = "В кабинете ХЛЕБНО OS откройте «Настройки → Кассы», нажмите «Добавить кассу», выберите точку и введите здесь 6-значный код. Код действует 10 минут и срабатывает один раз. Входить руководителем на кассе не нужно.";
    show("f-code"); srv(); $("ok").textContent = "Привязать";
    $("code").focus();
    $("code").addEventListener("input", () => {
      const d = $("code").value.replace(/\D/g, "").slice(0, 6);
      $("code").value = d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
    });
    $("ok").onclick = async () => {
      err(""); busy(true); $("ok").textContent = "Проверяем…";
      const r = await window.panel.pair($("code").value);
      busy(false); $("ok").textContent = "Привязать";
      if (r && r.error) { err(r.error); $("code").select(); }
    };
    $("code").addEventListener("keydown", (e) => { if (e.key === "Enter") $("ok").click(); });
    // Изменить адрес прямо здесь (например, опечатка): нужен PIN выхода.
    const chg = document.createElement("button"); chg.className = "sec"; chg.style.margin = "16px 0 0 8px"; chg.textContent = "Изменить адрес";
    $("ok").after(chg); chg.onclick = () => changeUrl();
  } else if (mode === "menu") {
    $("title").textContent = "Меню кассы"; $("lead").textContent = st.paired
      ? `Касса привязана${st.keyEncrypted === false ? " (ключ хранится без шифрования: в системе нет защищённого хранилища)" : ""}. Для любых действий нужен PIN выхода.`
      : "Касса не привязана. Для действий нужен PIN выхода.";
    show("f-url"); show("f-opts"); show("f-pin"); show("cancel"); show("extra"); $("ok").textContent = "Сохранить";
    $("ok").onclick = async () => {
      err(""); busy(true);
      const r = await window.panel.save({ pin: $("pin").value, serverUrl: $("url").value, autostart: $("auto").checked, customerDisplay: $("disp").checked });
      busy(false); if (r && r.error) err(r.error);
    };
    $("repair").onclick = async () => { err(""); const r = await window.panel.repair($("pin").value); if (r && r.error) err(r.error); };
    $("exit").onclick = async () => { err(""); const r = await window.panel.exit($("pin").value); if (r && r.error) err(r.error); };
  } else {
    $("title").textContent = "Нет связи с сервером";
    $("lead").textContent = "Касса ещё не открывалась на этом компьютере без связи, поэтому показать её нечем. Подключите интернет — касса откроется сама. Чеки, пробитые ранее, не потеряны: они лежат в очереди на диске. Если адрес указан с ошибкой, исправьте его.";
    srv();
    $("ok").textContent = "Повторить"; $("ok").onclick = () => window.panel.retry();
    window.panel.onStatus((t) => err(t || ""));
    timer = setInterval(() => window.panel.retry(), 8000);
    const chg = document.createElement("button"); chg.className = "sec"; chg.style.margin = "16px 0 0 8px"; chg.textContent = "Изменить адрес";
    $("ok").after(chg); chg.onclick = () => changeUrl();
  }

  function changeUrl() {
    clearInterval(timer);
    show("f-url"); show("f-pin"); show("srv", false); $("lead").textContent = "Введите правильный адрес сервера и PIN выхода. Адрес будет проверен, программа перезапустится.";
    $("pin-l").textContent = "PIN выхода"; $("ok").textContent = "Сохранить адрес"; $("url").focus();
    $("ok").onclick = async () => {
      err(""); busy(true);
      const r = await window.panel.changeUrl({ serverUrl: $("url").value, pin: $("pin").value });
      busy(false); if (r && r.error) err(r.error);
    };
  }
  $("cancel").onclick = () => window.panel.cancel();
  $("pin").addEventListener("keydown", (e) => { if (e.key === "Enter") $("ok").click(); });
})();
