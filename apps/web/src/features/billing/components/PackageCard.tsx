import { formatCents, type CreditPackage } from "@imob/shared";
import { Button } from "../../../shared/ui/Button";
import { Card } from "../../../shared/ui/Card";
import { cn } from "../../../shared/lib/cn";

interface PackageCardProps {
  pkg: CreditPackage;
  highlight?: boolean;
  buying: boolean;
  disabled: boolean;
  onBuy: () => void;
}

export function PackageCard({ pkg, highlight, buying, disabled, onBuy }: PackageCardProps) {
  const perProperty = pkg.priceCents / pkg.credits;
  return (
    <Card className={cn("flex flex-col gap-4 p-5", highlight && "ring-2 ring-brand-500")}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-stone-900">{pkg.label}</p>
          <p className="text-sm text-stone-600">{pkg.description}</p>
        </div>
        {highlight && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">Mais escolhido</span>}
      </div>
      <div>
        <p className="text-3xl font-semibold tracking-tight text-stone-900">{formatCents(pkg.priceCents)}</p>
        <p className="text-sm text-stone-600">
          {pkg.credits} {pkg.credits === 1 ? "imóvel" : "imóveis"}
          {pkg.credits > 1 && ` · ${formatCents(perProperty)} por imóvel`}
        </p>
      </div>
      <Button fullWidth variant={highlight ? "primary" : "secondary"} loading={buying} disabled={disabled} onClick={onBuy} className="mt-auto">
        Comprar
      </Button>
    </Card>
  );
}
