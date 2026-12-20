import { toast } from "sonner";
import { stellarExpertTxUrl } from "../wallet";

export const TxToast = {
  pending: () => toast.loading("Waiting for your signature and Testnet confirmation…"),
  dismiss: (id: string | number) => toast.dismiss(id),
  failed: (message: string) => toast.error(message),
  confirmed(text: string, hash?: string) {
    if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return toast.success(text);
    return toast.success(text, {
      id: hash,
      description: hash,
      duration: 12000,
      action: {
        label: "Stellar Expert",
        onClick: () => window.open(stellarExpertTxUrl(hash), "_blank", "noreferrer"),
      },
    });
  },
};
