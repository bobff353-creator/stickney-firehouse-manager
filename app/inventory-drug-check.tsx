'use client';
import { useEffect, useRef, useState } from 'react';
import {
  drugErrors,
  drugIssues,
  drugResponse,
  drugSchema,
  checkEntryOptions,
  responseArray,
  itemCheckFields,
  type DrugResponse,
} from './inventory-drug-model';
import type { InventoryRow } from './inventory-index';
import { displayExpiration, ExpirationField } from './inventory-expiration-field';
import './inventory/meter-check.css';
import './inventory/drug-check.css';

type Props = {
  initialOpen?: boolean;
  item: InventoryRow;
  apparatus: string;
  preview: boolean;
  canCheck: boolean;
  busy: boolean;
  onDirty: (id: string, dirty: boolean) => void;
  onSave: (
    response: DrugResponse,
    version: number,
    complete: boolean,
    photo: File | null,
  ) => Promise<InventoryRow>;
};
export default function DrugCheckEditor({
  initialOpen = false,
  item,
  apparatus,
  preview,
  canCheck,
  busy,
  onDirty,
  onSave,
}: Props) {
  const panel = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(initialOpen);
  const [base, setBase] = useState(item),
    [draft, setDraft] = useState(() => drugResponse(item.drug_response));
  const [saving, setSaving] = useState(false),
    [error, setError] = useState(''),
    [receipt, setReceipt] = useState(''),
    [photo, setPhoto] = useState<File | null>(null);
  const schema = drugSchema(base.drug_schema)!;
  const id = String(item.id),
    version = Number(base.drug_response_version || 0),
    incoming = Number(item.drug_response_version || 0);
  const dirty = JSON.stringify(draft) !== JSON.stringify(drugResponse(base.drug_response)) || Boolean(photo),
    conflict = incoming > version;
  useEffect(() => {
    onDirty(id, !preview && dirty);
    return () => onDirty(id, false);
  }, [id, dirty, preview, onDirty]);
  if (conflict && !dirty && !saving) {
    setBase(item);
    setDraft(drugResponse(item.drug_response));
  }
  const update = <K extends keyof DrugResponse>(key: K, value: DrugResponse[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setReceipt('');
    setError('');
  };
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const issues = drugIssues(schema, draft, today),
    disabled = preview || !canCheck || busy || saving;
  const medication = schema.mode === 'medication';
  const title = medication ? schema.title.replace(/\s+[-–] verify quantity and expiration$/i, '') : schema.title;
  const savedResponse = drugResponse(base.drug_response);
  const summary = preview
    ? 'Preview'
    : dirty
      ? 'Unsaved'
      : base.result === 'pending'
        ? base.drug_response
          ? 'Draft'
          : 'Pending'
        : base.result === 'pass'
          ? 'Saved'
          : 'Saved · review';
  const count =
    preview || (schema.mode === 'equipment_readings' && draft.count === '')
      ? schema.expectedQuantity
      : /^\d{1,3}$/.test(draft.count)
        ? Math.min(100, Number(draft.count))
        : 0;
  // Keep entered dates when correcting the count. Never assume the observed count.
  const containers =
    medication && !draft.count
      ? Math.max(draft.expirations.length, draft.locations.length, Math.min(schema.expectedQuantity, 2))
      : count;
  const setContainer = (key: 'expirations' | 'locations', index: number, text: string) =>
    update(
      key,
      Array.from({ length: containers }, (_, i) => (i === index ? text : draft[key][i] || '')),
    );
  const changeCount = (value: string) => {
    if (medication) {
      if (!value || !/^\d{1,3}$/.test(value) || Number(value) > 100) {
        update('count', value);
        return;
      }
      if (
        [...draft.expirations.slice(Number(value)), ...draft.locations.slice(Number(value))].some(Boolean) &&
        !window.confirm('Reducing the count removes entries above the new count. Continue?')
      )
        return;
    }
    const n =
      ['medication', 'equipment_readings'].includes(schema.mode) && /^\d{1,3}$/.test(value)
        ? Math.min(100, Number(value))
        : 0;
    setDraft((current) => ({
      ...current,
      count: value,
      expirations: Array.from({ length: n }, (_, i) => current.expirations[i] || ''),
      locations: Array.from({ length: n }, (_, i) => current.locations[i] || ''),
      ...(schema.mode === 'equipment_readings'
        ? {
            pressures: Array.from({ length: n }, (_, i) => current.pressures?.[i] || ''),
            fillLevels: Array.from({ length: n }, (_, i) => current.fillLevels?.[i] || ''),
            entries: Array.from({ length: n }, (_, i) => current.entries?.[i] || ''),
            bottleNumbers: Array.from({ length: n }, (_, i) => current.bottleNumbers?.[i] || ''),
          }
        : {}),
    }));
    setReceipt('');
    setError('');
  };
  function advance() {
    const current = panel.current;
    const section = current?.closest('.check-location-group');
    if (!current || !section) return;
    const rows = Array.from(section.querySelectorAll<HTMLDetailsElement>('.drug-medication > details'));
    const next = rows
      .slice(rows.indexOf(current) + 1)
      .find((row) => row.dataset.pending === 'true' && row.getClientRects().length);
    if (!next) return;
    setOpen(false);
    next.open = true;
    next.querySelector('summary')?.focus({ preventScroll: true });
    requestAnimationFrame(() => next.scrollIntoView({ block: 'start' }));
  }
  async function save(complete: boolean) {
    if (disabled || conflict) return;
    const errors = drugErrors(schema, draft, today, complete);
    if (complete && issues.length && !photo && !base.drug_photo_id)
      errors.push('Attach a photo documenting the issue.');
    if (errors.length) {
      setError(errors.join(' '));
      return;
    }
    setSaving(true);
    setError('');
    setReceipt('');
    try {
      const saved = await onSave(draft, version, complete, photo);
      setBase(saved);
      setDraft(drugResponse(saved.drug_response));
      setPhoto(null);
      if (complete && medication && saved.result !== 'pending') advance();
      setReceipt(
        complete ? 'Item saved. Review the check before submitting.' : 'Draft saved. This item remains pending.',
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : 'Save confirmation was not received. Refresh and review before retrying.',
      );
    } finally {
      setSaving(false);
    }
  }
  const dateField = (value: string, onChange: (value: string) => void, label: string) => (
    <ExpirationField value={value} onChange={onChange} label={label} today={today} disabled={disabled} />
  );
  return (
    <article
      className={'meter-check drug-check' + (medication ? ' drug-medication' : '')}
      aria-label={`${schema.title} check entry for ${apparatus}`}
    >
      {!medication && (
        <header>
          <div>
            <span>{apparatus} · EQUIPMENT CHECK</span>
            <h3>{schema.title}</h3>
            <p>
              {schema.location} · Required count {schema.expectedQuantity} ·{' '}
              {checkEntryOptions.find(([key]) => key === schema.mode)?.[1]}
            </p>
          </div>
          <strong>
            {preview
              ? 'Read-only preview'
              : base.result === 'pending'
                ? 'Pending'
                : base.result === 'pass'
                  ? 'Saved · satisfactory'
                  : 'Saved · review result'}
          </strong>
        </header>
      )}
      <details
        ref={panel}
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
        data-pending={base.result === 'pending'}
      >
        {medication ? (
          <summary className="drug-item-heading">
            <span className="drug-name">
              <strong>{title}</strong>
              <small>
                Required {schema.expectedQuantity}
                {savedResponse.count !== '' && ' · Counted ' + savedResponse.count}
              </small>
              {!open &&
                !dirty &&
                savedResponse.condition !== 'not_applicable' &&
                savedResponse.expirations.some(Boolean) && (
                  <small>
                    Expires{' '}
                    {savedResponse.expirations.map((date) => displayExpiration(date) || 'Missing').join(' · ')}
                  </small>
                )}
            </span>
            <span className="drug-state" data-state={summary}>
              {summary}
            </span>
            <span aria-hidden="true" className="drug-chevron">
              {open ? '−' : '+'}
            </span>
          </summary>
        ) : (
          <summary>
            {preview
              ? 'Preview logging fields'
              : dirty
                ? 'Continue unsaved entry'
                : base.drug_response
                  ? 'Review or edit saved entry'
                  : 'Record actual observations'}
          </summary>
        )}
        {conflict && (
          <p role="alert">
            Another crew member saved this item. Your edits remain here.{' '}
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                if (!dirty || window.confirm('Replace your unsaved entry with the latest saved entry?')) {
                  setBase(item);
                  setDraft(drugResponse(item.drug_response));
                  setPhoto(null);
                  setError('');
                  setReceipt('');
                }
              }}
            >
              Load latest saved entry
            </button>
          </p>
        )}
        <fieldset disabled={disabled} className="meter-fields">
          <legend>{medication ? schema.location : 'Observed result'}</legend>
          {medication ? (
            <div role="group" aria-label="Observed result" className="drug-results">
              {[
                ['satisfactory', 'Satisfactory'],
                ['issue', 'Issue'],
                ['not_applicable', 'N/A'],
              ].map(([key, label]) => (
                <button
                  type="button"
                  key={key}
                  aria-pressed={draft.condition === key}
                  onClick={() => update('condition', key)}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : (
            <label>
              Result
              <select value={draft.condition} onChange={(event) => update('condition', event.target.value)}>
                <option value="">Choose the observed result</option>
                <option value="satisfactory">Satisfactory — record observations</option>
                <option value="issue">Issue or unable to complete verification</option>
                <option value="not_applicable">Not applicable — explain why</option>
              </select>
            </label>
          )}
          {draft.condition !== 'not_applicable' && (
            <>
              {medication && (
                <div className="drug-count">
                  <label>
                    Actual count
                    <input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max="100"
                      step="1"
                      value={draft.count}
                      placeholder="Count"
                      onChange={(event) => changeCount(event.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => changeCount(String(schema.expectedQuantity))}
                    aria-pressed={draft.count === String(schema.expectedQuantity)}
                  >
                    Counted {schema.expectedQuantity}
                  </button>
                </div>
              )}
              {['quantity', 'equipment_readings'].includes(schema.mode) && (
                <label>
                  Actual quantity counted
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="100"
                    step="1"
                    value={draft.count}
                    onChange={(event) => changeCount(event.target.value)}
                  />
                </label>
              )}
              {medication && containers > 0 && (
                <>
                  <div className="drug-containers">
                    {Array.from({ length: containers }, (_, index) => (
                      <fieldset key={index} className="meter-fields">
                        <legend>Container {index + 1}</legend>
                        {dateField(
                          draft.expirations[index] || '',
                          (value) => setContainer('expirations', index, value),
                          'Expiration date',
                        )}
                        <label>
                          Observed location
                          <input
                            maxLength={240}
                            value={draft.locations[index] || ''}
                            placeholder="Enter or confirm below"
                            onChange={(event) => setContainer('locations', index, event.target.value)}
                          />
                        </label>
                      </fieldset>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="drug-location"
                    aria-pressed={
                      draft.locations.length === containers &&
                      draft.locations.every((location) => location === schema.location)
                    }
                    disabled={disabled}
                    onClick={() => {
                      if (
                        draft.locations.some((loc) => loc && loc !== schema.location) &&
                        !window.confirm(
                          'Replace the different location with the listed location for all containers?',
                        )
                      )
                        return;
                      update('locations', Array(containers).fill(schema.location));
                    }}
                  >
                    {draft.locations.length === containers &&
                    draft.locations.every((location) => location === schema.location)
                      ? '✓ Listed location confirmed'
                      : containers === 1
                        ? 'Confirm listed location'
                        : 'Confirm all at listed location'}
                  </button>
                </>
              )}
              {schema.mode === 'equipment_readings' && (
                <div className="drug-containers">
                  {Array.from({ length: count }, (_, index) => (
                    <fieldset key={index} className="meter-fields">
                      <legend>
                        Item {index + 1} of {count}
                      </legend>
                      {(schema.requiredFields || []).map((field) => {
                        const key = responseArray[field],
                          value = draft[key]?.[index] || '',
                          set = (value: string) =>
                            update(
                              key,
                              Array.from({ length: count }, (_, i) =>
                                i === index ? value : draft[key]?.[i] || '',
                              ),
                            );
                        return (
                          <div key={field}>
                            {field === 'expiration_date' ? (
                              dateField(value, set, 'Expiration date')
                            ) : field === 'fill_level' ? (
                              <label>
                                Fill level
                                <select value={value} onChange={(event) => set(event.target.value)}>
                                  <option value="">Choose level</option>
                                  <option value="empty">Empty</option>
                                  <option value="quarter">¼ full</option>
                                  <option value="half">½ full</option>
                                  <option value="three_quarters">¾ full</option>
                                  <option value="full">Full</option>
                                  <option value="unknown">Unable to verify</option>
                                </select>
                              </label>
                            ) : (
                              <>
                                <label>
                                  {field === 'psi' && schema.requiredFields?.includes('bottle_number')
                                    ? 'PSI (fill to 4500)'
                                    : itemCheckFields.find(([key]) => key === field)?.[1]}
                                  <input
                                    type={field === 'psi' ? 'number' : 'text'}
                                    min={field === 'psi' ? 0 : undefined}
                                    max={field === 'psi' ? 6000 : undefined}
                                    step="0.1"
                                    maxLength={field === 'bottle_number' ? 30 : 1000}
                                    disabled={value === 'unknown'}
                                    value={value === 'unknown' ? '' : value}
                                    onChange={(event) => set(event.target.value)}
                                  />
                                </label>
                                {(field === 'psi' || field === 'bottle_number') && (
                                  <label className="drug-unknown">
                                    <input
                                      type="checkbox"
                                      checked={value === 'unknown'}
                                      onChange={(event) => set(event.target.checked ? 'unknown' : '')}
                                    />
                                    Unable to verify {field === 'psi' ? 'PSI' : 'bottle number'}
                                  </label>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </fieldset>
                  ))}
                </div>
              )}
              {schema.mode === 'expiration_date' &&
                dateField(draft.value, (value) => update('value', value), 'Observed expiration date')}
              {['numeric', 'mileage', 'psi'].includes(schema.mode) && (
                <label>
                  {schema.mode === 'mileage'
                    ? 'Odometer reading'
                    : schema.mode === 'psi'
                      ? 'Pressure (PSI)'
                      : 'Numeric reading'}
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max={schema.mode === 'psi' ? 6000 : undefined}
                    step="0.1"
                    value={draft.value}
                    onChange={(event) => update('value', event.target.value)}
                  />
                </label>
              )}
              {schema.mode === 'fill_level' && (
                <label>
                  Observed fill level
                  <select value={draft.value} onChange={(event) => update('value', event.target.value)}>
                    <option value="">Choose the observed level</option>
                    <option value="empty">Empty</option>
                    <option value="quarter">¼ full</option>
                    <option value="half">½ full</option>
                    <option value="three_quarters">¾ full</option>
                    <option value="full">Full</option>
                  </select>
                </label>
              )}
              {schema.mode === 'text' && (
                <label>
                  Observed entry
                  <textarea
                    maxLength={4000}
                    rows={3}
                    value={draft.value}
                    onChange={(event) => update('value', event.target.value)}
                  />
                </label>
              )}
            </>
          )}
          <label>
            {medication
              ? draft.condition === 'not_applicable'
                ? 'Why does this not apply?'
                : issues.length
                  ? 'Describe the issue'
                  : 'Comments (optional)'
              : 'Comments / issue / reason'}
            <textarea
              rows={medication ? 2 : 3}
              maxLength={4000}
              value={draft.notes}
              onChange={(event) => update('notes', event.target.value)}
            />
          </label>
          {!!issues.length && (
            <div className="meter-attention">
              <strong>Needs attention</strong>
              <ul>
                {issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
              <label>
                Photo documenting the issue
                <input
                  type="file"
                  accept="image/*"
                  onChange={(event) => setPhoto(event.target.files?.[0] || null)}
                />
              </label>
              {base.drug_photo_id && !photo && <p>A previously saved issue photo is attached.</p>}
            </div>
          )}
        </fieldset>
        {!preview && (
          <footer>
            <p role={error ? 'alert' : 'status'}>
              {error ||
                receipt ||
                (dirty
                  ? 'Unsaved changes'
                  : medication
                    ? ''
                    : 'Saved observations stay with this check and its original logging format.')}
            </p>
            <div>
              {base.result === 'pending' && (
                <button type="button" disabled={disabled || conflict || !dirty} onClick={() => void save(false)}>
                  Save draft
                </button>
              )}
              <button
                type="button"
                className="ops-primary"
                disabled={disabled || conflict || (!dirty && base.result !== 'pending')}
                onClick={() => void save(true)}
              >
                Save item result
              </button>
            </div>
          </footer>
        )}
      </details>
    </article>
  );
}
