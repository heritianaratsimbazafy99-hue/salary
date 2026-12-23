import { fieldClass, labelClass } from "@/components/ui/Input";
import { DEPARTURE_REASONS } from "@/lib/employees/agency-schemas";

export function DepartureReason() {
  return (
    <div className="grid min-w-0 gap-2">
      <label htmlFor="departure-reason" className={labelClass}>
        Motif du départ <span aria-hidden="true" className="text-danger">*</span>
      </label>
      <select id="departure-reason" name="reason" className={fieldClass} required defaultValue="">
        <option value="" disabled>Choisir un motif</option>
        {Object.entries(DEPARTURE_REASONS).map(([value, label]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
    </div>
  );
}
