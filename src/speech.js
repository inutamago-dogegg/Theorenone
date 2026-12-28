const speechInput = (() => {
  async function post(action) {
    const response = await fetch("/speech/" + action, {
      method: "POST", headers: {"X-Theorenone":"1"},
    });
    return response.ok && (await response.text()) === "yes";
  }
  let ready;
  return {
    ready: () => ready ??= post("ready").catch(() => false),
    disclosure: "話した声は、Windowsの音声入力を通してMicrosoftへ送られ、文字になって返ります。費用はかかりません。Theorenoneは音声を受け取りません。",
    failure: "Windowsの音声入力を開けませんでした。Windowsキー+Hでも開けます。",
    start(field) {
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
      return document.activeElement === field && post("start");
    },
  };
})();
