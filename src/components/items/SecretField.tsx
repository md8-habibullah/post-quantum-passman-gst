import { useState } from "react";
import { ChevronUp, Eye, EyeOff, Wand2 } from "lucide-react";
import type { FieldSpec, ItemType } from "../../backend";
import { StrengthMeter } from "../lock/StrengthMeter";
import { IconButton } from "../ui/Button";
import { Field, TextInput } from "../ui/Inputs";
import { PasswordGenerator } from "./PasswordGenerator";

/** Fields that get the password generator and a strength meter. */
const GENERATE_FOR = new Set(["login:password", "sshKey:passphrase"]);

/** A secret text field (card numbers, passphrases, ID numbers) with its own show/hide toggle. */
export function SecretField({ spec, value, onChange, itemType, label = spec.label }: { spec: FieldSpec; value: string; onChange: (v: string) => void; itemType: ItemType; label?: string }) {
  const [show, setShow] = useState(false);
  const [gen, setGen] = useState(false);
  /** The box was empty when the generator opened: it takes each password as it is made, so one press is enough. */
  const [live, setLive] = useState(false);
  const generate = GENERATE_FOR.has(`${itemType}:${spec.key}`);
  const toggle = () => {
    if (!gen) { setLive(!value); if (!value) setShow(true); }
    setGen(!gen);
  };
  return (
    <div className="flex flex-col gap-2.5">
      <Field
        label={label}
        trailing={
          generate ? (
            <button type="button" onClick={toggle} aria-expanded={gen} className="pressable inline-flex items-center gap-1.5 rounded-sm px-1.5 py-1 text-small font-semibold text-accent-ink hover:text-accent-ink-hi pointer-coarse:min-h-10">
              {gen ? <ChevronUp className="size-4" aria-hidden /> : <Wand2 className="size-4" aria-hidden />} {gen ? "Hide" : "Generate"}
            </button>
          ) : undefined
        }
      >
        {({ id }) => (
          <div className="relative">
            <TextInput id={id} mono type={show ? "text" : "password"} autoComplete={generate ? "new-password" : "off"} value={value} placeholder={spec.placeholder} inputMode={spec.key === "number" || spec.key === "code" || spec.key === "pin" ? "numeric" : undefined} onChange={(e) => { setLive(false); onChange(e.target.value); }} className="pr-11" />
            <IconButton label={show ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} size="sm" className="absolute top-1/2 right-1 -translate-y-1/2" onClick={() => setShow((v) => !v)}>
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </IconButton>
          </div>
        )}
      </Field>
      {generate && value && <StrengthMeter password={value} />}
      {gen && <PasswordGenerator onRoll={live ? onChange : undefined} onUse={(p) => { onChange(p); setShow(true); setGen(false); }} onClose={() => setGen(false)} />}
    </div>
  );
}

