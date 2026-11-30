import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type ChangeEvent, type KeyboardEvent, type ReactNode, useId, useMemo, useState } from 'react'
import {
  type Control,
  Controller,
  type FieldErrors,
  useFieldArray,
  useForm,
  type UseFormRegister,
  useWatch,
} from 'react-hook-form'

import { eventsKeys, popularTags } from '../../api/events'
import { uploadImage } from '../../api/images'
import { CANCELLATION_HOURS, CATEGORIES, type Category, type EventWrite } from '../../api/types'
import { apiErrorCode, apiErrorMessage } from '../../utils/apiErrors'
import { CANCELLATION_LABELS, CATEGORY_NAMES } from '../../utils/format'
import {
  type EventFormInput,
  type EventFormValues,
  eventFormSchema,
  formToEventWrite,
  normalizeTag,
  PARTICIPANTS_MAX,
  TAG_MAX,
  TAG_MIN,
  TAGS_MAX,
} from '../../validation/eventForm'
import { Button } from '../ui/Button'
import { FormError } from '../ui/FormError'
import { TextField } from '../ui/TextField'
import { EventArt } from './EventArt'
import { RichTextEditor } from './RichTextEditor'

const TAG_SUGGESTIONS = 50
const SUGGESTIONS_STALE_MS = 5 * 60 * 1000
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024
const ACCEPTED_IMAGES = 'image/jpeg,image/png,image/webp'
const PERSON_ROLES = ['director', 'performer', 'speaker']

// Server codes that belong to one field; the message is shown under that field.
const FIELD_CODES: Partial<Record<string, keyof EventFormInput>> = {
  STARTS_IN_PAST: 'starts_at',
  CAPACITY_BELOW_SEATS_TAKEN: 'capacity',
  UNKNOWN_IMAGE: 'image',
  IMAGE_NOT_OWNED: 'image',
}

const selectClass = 'border border-rule bg-paper px-3 py-2 text-ink aria-invalid:border-danger'

interface EventFormProps {
  defaultValues: EventFormInput
  /** On create the start must be in the future. */
  creating: boolean
  /** On edit: capacity cannot go below the seats already reserved. */
  seatsTaken?: number
  submitLabel: string
  onSubmit: (body: EventWrite) => Promise<unknown>
}

export function EventForm({ defaultValues, creating, seatsTaken, submitLabel, onSubmit }: EventFormProps) {
  const schema = useMemo(() => eventFormSchema({ creating }), [creating])
  const form = useForm<EventFormInput, unknown, EventFormValues>({
    resolver: zodResolver(schema),
    defaultValues,
  })
  const { errors, isSubmitting } = form.formState
  const categoryId = useId()
  const cancellationId = useId()

  const submit = form.handleSubmit(async (values) => {
    try {
      await onSubmit(formToEventWrite(values))
    } catch (error) {
      const code = apiErrorCode(error)
      const field = code ? FIELD_CODES[code] : undefined
      form.setError(field ?? 'root.server', { message: apiErrorMessage(error) }, { shouldFocus: true })
    }
  })

  return (
    <form noValidate onSubmit={submit} className="grid max-w-3xl gap-10">
      <Section title="About">
        <TextField label="Title" error={errors.title?.message} {...form.register('title')} />
        <div className="flex flex-col gap-1">
          <label htmlFor={categoryId} className="text-sm font-medium text-ink">
            Category
          </label>
          <select
            id={categoryId}
            className={selectClass}
            aria-invalid={errors.category ? true : undefined}
            aria-describedby={errors.category ? `${categoryId}-error` : undefined}
            {...form.register('category')}
          >
            <option value="" disabled>
              Choose a category
            </option>
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {CATEGORY_NAMES[category]}
              </option>
            ))}
          </select>
          {errors.category && (
            <p id={`${categoryId}-error`} className="text-sm text-danger">
              {errors.category.message}
            </p>
          )}
        </div>
        <Controller
          control={form.control}
          name="description"
          render={({ field, fieldState }) => (
            <RichTextEditor
              label="Description"
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              error={fieldState.error?.message}
              hint="Headings, bold, italic, links, lists and quotes."
            />
          )}
        />
      </Section>

      <Section title="When and where">
        <p className="text-small text-muted">Times are in Belgrade time, as on the event page.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Starts"
            type="datetime-local"
            error={errors.starts_at?.message}
            {...form.register('starts_at')}
          />
          <TextField
            label="Ends"
            type="datetime-local"
            error={errors.ends_at?.message}
            {...form.register('ends_at')}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="City" error={errors.city?.message} {...form.register('city')} />
          <TextField label="Venue" error={errors.venue?.message} {...form.register('venue')} />
        </div>
        <TextField
          label="Address (optional)"
          error={errors.address?.message}
          {...form.register('address')}
        />
      </Section>

      <Section title="Seats, price and cancellation">
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            label="Seats"
            type="number"
            min={Math.max(1, seatsTaken ?? 0)}
            step={1}
            inputMode="numeric"
            error={errors.capacity?.message}
            {...(seatsTaken ? { hint: `${seatsTaken} already reserved.` } : {})}
            {...form.register('capacity', { valueAsNumber: true })}
          />
          <TextField
            label="Price in RSD"
            type="number"
            min={0}
            step="any"
            inputMode="decimal"
            hint="0 means free."
            error={errors.price?.message}
            {...form.register('price', { valueAsNumber: true })}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={cancellationId} className="text-sm font-medium text-ink">
            Reservations can be cancelled
          </label>
          <select
            id={cancellationId}
            className={selectClass}
            {...form.register('cancellation_hours', { setValueAs: (value: string | number) => Number(value) })}
          >
            {CANCELLATION_HOURS.map((hours) => (
              <option key={hours} value={hours}>
                {CANCELLATION_LABELS[hours]}
              </option>
            ))}
          </select>
        </div>
      </Section>

      <Section title="People and tags">
        <ParticipantsField control={form.control} errors={errors} register={form.register} />
        <Controller
          control={form.control}
          name="tags"
          render={({ field, fieldState }) => (
            <TagsField value={field.value} onChange={field.onChange} error={fieldState.error?.message} />
          )}
        />
      </Section>

      <Section title="Image">
        <Controller
          control={form.control}
          name="image"
          render={({ field, fieldState }) => (
            <ImageField
              value={field.value}
              onChange={field.onChange}
              control={form.control}
              error={fieldState.error?.message}
            />
          )}
        />
      </Section>

      <div className="grid gap-4">
        <FormError message={errors.root?.server?.message} />
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Saving…' : submitLabel}
          </Button>
          <Link to="/organizer/events" className="text-small text-ink underline-offset-4 hover:underline">
            Back to my events
          </Link>
        </div>
      </div>
    </form>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="grid gap-5 border-t border-ink pt-4">
      <h2 id={id} className="display text-h3">
        {title}
      </h2>
      {children}
    </section>
  )
}

type FormControl = Control<EventFormInput, unknown, EventFormValues>

interface ParticipantsFieldProps {
  control: FormControl
  errors: FieldErrors<EventFormInput>
  register: UseFormRegister<EventFormInput>
}

function ParticipantsField({ control, errors, register }: ParticipantsFieldProps) {
  const { fields, append, remove } = useFieldArray({ control, name: 'participants' })
  const rolesId = useId()

  return (
    <fieldset className="grid gap-4">
      <legend className="mb-2 text-sm font-medium text-ink">Participants (optional)</legend>
      <datalist id={rolesId}>
        {PERSON_ROLES.map((role) => (
          <option key={role} value={role} />
        ))}
      </datalist>
      {fields.map((field, index) => (
        <fieldset
          key={field.id}
          className="grid gap-3 border-b border-rule pb-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-start"
        >
          <legend className="eyebrow mb-1">Person {index + 1}</legend>
          <TextField
            label="Name"
            error={errors.participants?.[index]?.name?.message}
            {...register(`participants.${index}.name`)}
          />
          <TextField
            label="Role (optional)"
            list={rolesId}
            error={errors.participants?.[index]?.role?.message}
            {...register(`participants.${index}.role`)}
          />
          <Button
            variant="text"
            className="justify-self-start sm:mt-8"
            onClick={() => remove(index)}
            aria-label={`Remove person ${index + 1}`}
          >
            Remove
          </Button>
        </fieldset>
      ))}
      {errors.participants?.message && (
        <p className="text-sm text-danger">{errors.participants.message}</p>
      )}
      {fields.length < PARTICIPANTS_MAX && (
        <Button
          variant="secondary"
          className="justify-self-start"
          onClick={() => append({ name: '', role: '' }, { shouldFocus: true })}
        >
          Add person
        </Button>
      )}
    </fieldset>
  )
}

interface TagsFieldProps {
  value: string[]
  onChange: (tags: string[]) => void
  error: string | undefined
}

/** Free tags. Typing suggests the tags other events use; Enter or a comma adds one. */
function TagsField({ value, onChange, error }: TagsFieldProps) {
  const id = useId()
  const [draft, setDraft] = useState('')
  const [problem, setProblem] = useState<string>()
  const suggestions = useQuery({
    queryKey: eventsKeys.tags(TAG_SUGGESTIONS),
    queryFn: () => popularTags(TAG_SUGGESTIONS),
    staleTime: SUGGESTIONS_STALE_MS,
  })
  const message = problem ?? error

  function add() {
    const tag = normalizeTag(draft)
    if (!tag) {
      return
    }
    if (tag.length < TAG_MIN || tag.length > TAG_MAX) {
      setProblem(`A tag has ${TAG_MIN} to ${TAG_MAX} characters.`)
      return
    }
    if (!value.includes(tag)) {
      if (value.length >= TAGS_MAX) {
        setProblem(`Use at most ${TAGS_MAX} tags.`)
        return
      }
      onChange([...value, tag])
    }
    setDraft('')
    setProblem(undefined)
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter' || event.key === ',') {
      // Enter would submit the whole form.
      event.preventDefault()
      add()
    }
  }

  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        Tags (optional)
      </label>
      {value.length > 0 && (
        <ul aria-label="Chosen tags" className="flex flex-wrap gap-2">
          {value.map((tag) => (
            <li key={tag} className="flex items-center gap-1 bg-field py-1 pr-1 pl-2 text-small">
              #{tag}
              <button
                type="button"
                aria-label={`Remove tag ${tag}`}
                className="px-1 text-muted hover:text-ink"
                onClick={() => onChange(value.filter((t) => t !== tag))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input
          id={id}
          list={`${id}-suggestions`}
          value={draft}
          maxLength={TAG_MAX + 10}
          aria-invalid={message ? true : undefined}
          aria-describedby={`${id}-hint${message ? ` ${id}-error` : ''}`}
          className="min-w-0 flex-1 border border-rule bg-transparent px-3 py-2 text-ink aria-invalid:border-danger"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <Button variant="secondary" onClick={add} disabled={!draft.trim()}>
          Add tag
        </Button>
      </div>
      <datalist id={`${id}-suggestions`}>
        {(suggestions.data ?? [])
          .filter((tag) => !value.includes(tag))
          .map((tag) => (
            <option key={tag} value={tag} />
          ))}
      </datalist>
      <p id={`${id}-hint`} className="text-sm text-muted">
        Up to {TAGS_MAX}. Press Enter or a comma to add one.
      </p>
      {message && (
        <p id={`${id}-error`} className="text-sm text-danger">
          {message}
        </p>
      )}
    </div>
  )
}

interface ImageFieldProps {
  value: string | null
  onChange: (url: string | null) => void
  control: FormControl
  error: string | undefined
}

/** Uploads as soon as a file is chosen; the form keeps only the URL the server returns. */
function ImageField({ value, onChange, control, error }: ImageFieldProps) {
  const id = useId()
  const category = useWatch({ control, name: 'category' }) as Category | ''
  const [tooBig, setTooBig] = useState(false)
  const upload = useMutation({ mutationFn: uploadImage, onSuccess: (url) => onChange(url) })

  function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Cleared, so choosing the same file again still fires a change.
    event.target.value = ''
    if (!file) {
      return
    }
    upload.reset()
    setTooBig(file.size > MAX_UPLOAD_BYTES)
    if (file.size <= MAX_UPLOAD_BYTES) {
      upload.mutate(file)
    }
  }

  const message = tooBig
    ? 'The image is larger than 5 MB.'
    : upload.isError
      ? apiErrorMessage(upload.error)
      : error

  return (
    <div className="grid gap-3">
      <div className="max-w-md">
        <EventArt image={value} category={category || 'other'} shape="wide" />
      </div>
      <p className="text-small text-muted">
        {value ? 'Your image.' : 'No image yet: the event shows its category motif.'} JPEG, PNG
        or WebP up to 5 MB. It is resized to 1600 pixels and its location data is removed.
      </p>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <input
          id={id}
          type="file"
          accept={ACCEPTED_IMAGES}
          className="peer sr-only"
          disabled={upload.isPending}
          aria-describedby={message ? `${id}-error` : undefined}
          onChange={onFile}
        />
        <label
          htmlFor={id}
          className="cursor-pointer border border-ink px-4 py-2 font-medium text-ink peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-accent peer-disabled:opacity-60 hover:bg-ink hover:text-paper"
        >
          {value ? 'Replace image' : 'Upload image'}
        </label>
        {value && (
          <Button variant="text" onClick={() => onChange(null)} disabled={upload.isPending}>
            Remove image
          </Button>
        )}
        <span aria-live="polite" className="text-small text-muted">
          {upload.isPending ? 'Uploading…' : ''}
        </span>
      </div>
      {message && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
    </div>
  )
}
