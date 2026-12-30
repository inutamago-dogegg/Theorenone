// 帯に置いたメニュー。押したら閉じ、押したボタンの下に出す。
for (const menu of document.querySelectorAll(".menu[popover]")) {
  const opener = document.querySelector('[popovertarget="'+menu.id+'"]');
  opener.setAttribute("aria-haspopup","menu");
  menu.addEventListener("toggle", e => {
    if (e.newState !== "open") return;
    // キーは変えられるので、開くたびに今の割り当てを右に出す。
    for (const b of menu.querySelectorAll("button[id]")) {
      const key = commandLabel(commandIds[b.id] ?? b.id);
      if (key) b.dataset.key = key;
      else delete b.dataset.key;
    }
    const at = opener.getBoundingClientRect(), box = menu.getBoundingClientRect();
    menu.style.left = Math.max(4,Math.min(at.left,innerWidth-box.width-4))+"px";
    menu.style.top = Math.max(4,Math.min(at.bottom+2,innerHeight-box.height-4))+"px";
    menu.querySelector("button:not(:disabled)")?.focus({focusVisible:false});
    menuOpened(menu,()=>menu.hidePopover());
  });
  menu.addEventListener("click", e => { if (e.target.closest("button")) menu.hidePopover(); },true);
  menu.addEventListener("keydown", e => {
    if (!["ArrowDown","ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const items = [...menu.querySelectorAll("button:not(:disabled)")].filter(b=>b.offsetParent || b.getClientRects().length);
    items[(items.indexOf(document.activeElement)+(e.key==="ArrowDown" ? 1 : items.length-1))%items.length]?.focus();
  });
}
