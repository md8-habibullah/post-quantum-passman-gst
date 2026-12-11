import { useEffect, useRef } from "react";
import { app } from "../../state/app";
import { icons, wantIcon } from "../../state/icons";
import { useStore } from "../../state/store";
import { Avatar } from "./Avatar";

/** An item's tile: the icon its owner chose, else its website's icon, else the initials. */
export function ItemAvatar({ title, site, own, size = 40, dim }: { title: string; site?: string; own?: string; size?: number; dim?: boolean }) {
  // with an icon of its own, the website is not asked at all
  const on = useStore(app, (s) => s.device?.siteIcons === true) && !own;
  const icon = useStore(icons, (s) => (on && site ? s.known[site] : undefined));
  const round = useStore(icons, (s) => s.round);
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!on || !site || icon !== undefined || !el) return;
    if (typeof IntersectionObserver === "undefined") { wantIcon(site); return; }
    // only for rows on screen or nearly: a vault can hold thousands
    const watch = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      watch.disconnect();
      wantIcon(site);
    }, { rootMargin: "200px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, [on, site, icon, round]);

  return (
    <span ref={box} className="inline-flex shrink-0">
      {own ? (
        <span aria-hidden data-own-icon className={`site-tile block overflow-hidden rounded-lg select-none ${dim ? "opacity-60" : ""}`} style={{ width: size, height: size }}>
          <img src={own} alt="" draggable={false} className="size-full object-contain" />
        </span>
      ) : icon ? (
        <span aria-hidden data-site-icon className={`site-tile grid place-items-center rounded-lg select-none ${dim ? "opacity-60" : ""}`} style={{ width: size, height: size }}>
          <img src={icon} alt="" draggable={false} className="object-contain" style={{ width: Math.round(size * 0.62), height: Math.round(size * 0.62) }} />
        </span>
      ) : (
        <Avatar title={title} size={size} dim={dim} />
      )}
    </span>
  );
}
