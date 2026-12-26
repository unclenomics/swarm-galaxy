import { useGT } from "gt-react";
import { XIcon } from "lucide-react";

import { Button } from "../ui/button";

export function GalaxyWindowCloseButton({ onClose }: { onClose: () => void }) {
  const gt = useGT();
  const label = gt`Close`;
  return (
    <Button
      variant="ghost-destructive"
      size="icon-lg"
      aria-label={label}
      title={label}
      onClick={onClose}
    >
      <XIcon aria-hidden="true" />
    </Button>
  );
}
