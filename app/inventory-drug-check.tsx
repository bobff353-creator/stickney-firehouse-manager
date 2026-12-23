'use client';
import { useEffect, useRef, useState } from 'react';
import {
  drugErrors,
  needsTopOff,
  lowDailyPressure,
  singleRitBottle,
  topOffMessage,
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
  const lowPressure = needsTopOff(schema, draft);
  const rit = singleRitBottle(schema, draft);
  const missingBottle = rit && draft.count === '0' && draft.condition !== 'not_applicable';
  function selectResult(result: string) {
    if (rit && result === 'missing') {
      if ((draft.bottleNumbers?.some(Boolean) || draft.pressures?.some(Boolean)) &&
          !window.confirm('Mark the bottle missing and clear its bottle number and pressure?')) return;
      setDraft({...draft, condition:'issue', count:'0', bottleNumbers:[], pressures:[]});
    } else if (rit && draft.count === '0') {
      setDraft({...draft, condition:result, count:''});
    } else {
      update('condition', result);
    }
    setReceipt('');
    setError('');
  }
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
  // Use this check's inventory snapshot. Never replace an edit, even an explicit blank.
  const listedLocation = medication && schema.location.trim() && schema.location.length <= 240 ? schema.location : '';
  const locationAt = (response: DrugResponse, index: number) =>
    response.locations[index] ?? listedLocation;
  const setContainer = (key: 'expirations' | 'locations', index: number, text: string) =>
    update(
      key,
      Array.from({ length: containers }, (_, i) => (i === index ? text : key === 'locations' ? locationAt(draft, i) : draft[key][i] || '')),
    );
  const changeCount = (value: string) => {
    if (medication) {
      if (!value || !/^\d{1,3}$/.test(value) || Number(value) > 100) {
        update('count', value);
        return;
      }
      if (
        [...draft.expirations.slice(Number(value)), ...draft.locations.slice(Number(value)).filter(location => location !== listedLocation)].some(Boolean) &&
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
      locations: Array.from({ length: n }, (_, i) => locationAt(current, i)),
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
    let response = draft;
    if (medication && count > 0 && draft.condition !== 'not_applicable') {
      response = { ...draft, locations: Array.from({ length: count }, (_, i) => locationAt(draft, i)) };
    }
    if (rit && !draft.count && draft.condition !== 'not_applicable') {
      // One pair of readings represents one bottle. Never infer presence from
      // the expected quantity on an unanswered draft or a missing report.
      const observed = [draft.bottleNumbers?.[0], draft.pressures?.[0]].some(v => v?.trim() && v !== 'unknown');
      if (observed || (complete && draft.condition === 'satisfactory')) response = {...draft, count:'1'};
    }
    const errors = drugErrors(schema, response, today, complete);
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
      const saved = await onSave(response, version, complete, photo);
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
              {schema.location} · {rit ? 'Bottle number and PSI' : <>
                Required count {schema.expectedQuantity} · {checkEntryOptions.find(([key]) => key === schema.mode)?.[1]}
              </>}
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
              <select value={missingBottle ? 'missing' : draft.condition} onChange={(event) => selectResult(event.target.value)}>
                <option value="">Choose the observed result</option>
                <option value="satisfactory">Satisfactory — record observations</option>
                {rit && <option value="missing">Bottle missing</option>}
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
              {!rit && ['quantity', 'equipment_readings'].includes(schema.mode) && (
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
                            value={locationAt(draft, index)}
                            placeholder="Enter observed location"
                            onChange={(event) => setContainer('locations', index, event.target.value)}
                          />
                        </label>
                      </fieldset>
                    ))}
                  </div>
                  {listedLocation && (draft.locations.some(loc => loc !== listedLocation) ? (
                    <button type="button" className="drug-location" disabled={disabled} onClick={() => {
                      if (draft.locations.some(loc => loc && loc !== listedLocation) &&
                        !window.confirm('Replace your location entries with the inventory location?')) return;
                      update('locations', Array(containers).fill(listedLocation));
                    }}>Restore inventory location{containers > 1 ? ' for all containers' : ''}</button>
                  ) : <small>From inventory. Check the location and edit it if needed.</small>)}
                </>
              )}
              {schema.mode === 'equipment_readings' && (
                <div className="drug-containers">
                  {Array.from({ length: count }, (_, index) => (
                    <fieldset key={index} className="meter-fields">
                      <legend>
                        {rit ? 'R.I.T. bottle' : `Item ${index + 1} of ${count}`}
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
                                  {field === 'psi' && schema.minimumPsi ? 'Pressure (PSI) · 4,100 minimum'
                                    : field === 'psi' && schema.requiredFields?.includes('bottle_number')
                                    ? 'PSI (fill to 4500)'
                                    : itemCheckFields.find(([key]) => key === field)?.[1]}
                                  <input
                                    type={field === 'psi' ? 'number' : 'text'}
                                    min={field === 'psi' ? schema.minimumPsi ?? 0 : undefined}
                                    aria-invalid={field === 'psi' && lowDailyPressure(schema, value) || undefined}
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
                      ? (schema.minimumPsi ? 'Pressure (PSI) · 4,100 minimum' : 'Pressure (PSI)')
                      : 'Numeric reading'}
                  <input
                    type="number"
                    inputMode="decimal"
                    min={schema.minimumPsi ?? 0}
                    aria-invalid={lowDailyPressure(schema, draft.value) || undefined}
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
          {lowPressure && <div role="alert" className="meter-attention">{topOffMessage}</div>}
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
                <button type="button" disabled={disabled || conflict || lowPressure || !dirty} onClick={() => void save(false)}>
                  Save draft
                </button>
              )}
              <button
                type="button"
                className="ops-primary"
                disabled={disabled || conflict || lowPressure || (!dirty && base.result !== 'pending')}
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
