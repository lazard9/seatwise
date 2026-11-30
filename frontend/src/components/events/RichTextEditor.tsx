import { type Editor, EditorContent, useEditor, useEditorState } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { type ReactNode, useEffect, useId } from 'react'

interface RichTextEditorProps {
  label: string
  value: string
  onChange: (html: string) => void
  onBlur?: () => void
  error?: string | undefined
  hint?: string
}

// Only what the server keeps: paragraphs, h2 to h4, bold, italic, underline, strike,
// links, lists and quotes. A pasted h1 becomes a paragraph, because level 1 is not allowed.
const extensions = [
  StarterKit.configure({
    heading: { levels: [2, 3, 4] },
    code: false,
    codeBlock: false,
    horizontalRule: false,
    link: {
      openOnClick: false,
      protocols: ['http', 'https', 'mailto'],
      HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
    },
  }),
]

const SAFE_LINK = /^(https?:\/\/|mailto:)/i
// The editor keeps an empty paragraph at the end so the cursor can leave a list or a quote.
const TRAILING_EMPTY = /(<p><\/p>)+$/

/** The editor's HTML without empty paragraphs at the end; an empty editor gives ''. */
function editorHtml(editor: Editor): string {
  return editor.isEmpty ? '' : editor.getHTML().replace(TRAILING_EMPTY, '')
}

/** The description editor. It sends HTML; the server cleans it again before saving. */
export function RichTextEditor({ label, value, onChange, onBlur, error, hint }: RichTextEditorProps) {
  const id = useId()
  const labelId = `${id}-label`
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ')

  const attributes: Record<string, string> = {
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-labelledby': labelId,
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(error ? { 'aria-invalid': 'true' } : {}),
    class: 'event-description min-h-48 max-w-none px-3 py-3',
  }
  const editor = useEditor({
    extensions,
    content: value,
    editorProps: { attributes },
    onUpdate: ({ editor: current }) => onChange(editorHtml(current)),
    onBlur: () => onBlur?.(),
  })

  // An error appears after the editor exists; update its attributes in place, so the
  // cursor and the undo history stay.
  const attributesKey = JSON.stringify(attributes)
  useEffect(() => {
    editor?.setOptions({ editorProps: { attributes: JSON.parse(attributesKey) as Record<string, string> } })
  }, [editor, attributesKey])

  return (
    <div className="flex flex-col gap-1">
      <span id={labelId} className="text-sm font-medium text-ink">
        {label}
      </span>
      <div className={`border ${error ? 'border-danger' : 'border-rule'}`}>
        {editor && <Toolbar editor={editor} />}
        <EditorContent editor={editor} />
      </div>
      {hint && (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}

function Toolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      paragraph: e.isActive('paragraph'),
      h2: e.isActive('heading', { level: 2 }),
      h3: e.isActive('heading', { level: 3 }),
      h4: e.isActive('heading', { level: 4 }),
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      bulletList: e.isActive('bulletList'),
      orderedList: e.isActive('orderedList'),
      blockquote: e.isActive('blockquote'),
      link: e.isActive('link'),
    }),
  })
  const chain = () => editor.chain().focus()

  function editLink() {
    const previous = (editor.getAttributes('link').href as string | undefined) ?? ''
    const href = window.prompt('Link address (https://…)', previous)
    if (href === null) {
      return
    }
    if (href.trim() === '') {
      chain().extendMarkRange('link').unsetLink().run()
      return
    }
    if (SAFE_LINK.test(href.trim())) {
      chain().extendMarkRange('link').setLink({ href: href.trim() }).run()
    }
  }

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      className="flex flex-wrap gap-x-1 gap-y-1 border-b border-rule px-1 py-1"
    >
      <Tool label="Paragraph" active={state.paragraph} onClick={() => chain().setParagraph().run()}>
        P
      </Tool>
      <Tool label="Heading 2" active={state.h2} onClick={() => chain().toggleHeading({ level: 2 }).run()}>
        H2
      </Tool>
      <Tool label="Heading 3" active={state.h3} onClick={() => chain().toggleHeading({ level: 3 }).run()}>
        H3
      </Tool>
      <Tool label="Heading 4" active={state.h4} onClick={() => chain().toggleHeading({ level: 4 }).run()}>
        H4
      </Tool>
      <Separator />
      <Tool label="Bold" active={state.bold} onClick={() => chain().toggleBold().run()}>
        <span className="font-bold">B</span>
      </Tool>
      <Tool label="Italic" active={state.italic} onClick={() => chain().toggleItalic().run()}>
        <span className="italic">I</span>
      </Tool>
      <Tool label="Link" active={state.link} onClick={editLink}>
        <span className="underline">Link</span>
      </Tool>
      <Separator />
      <Tool label="Bulleted list" active={state.bulletList} onClick={() => chain().toggleBulletList().run()}>
        • List
      </Tool>
      <Tool label="Numbered list" active={state.orderedList} onClick={() => chain().toggleOrderedList().run()}>
        1. List
      </Tool>
      <Tool label="Quote" active={state.blockquote} onClick={() => chain().toggleBlockquote().run()}>
        Quote
      </Tool>
    </div>
  )
}

interface ToolProps {
  label: string
  active: boolean
  onClick: () => void
  children: ReactNode
}

function Tool({ label, active, onClick, children }: ToolProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className="min-w-9 px-2 py-1 font-mono text-label text-ink hover:bg-field aria-pressed:bg-ink aria-pressed:text-paper"
    >
      {children}
    </button>
  )
}

function Separator() {
  return <span aria-hidden="true" className="mx-1 w-px self-stretch bg-rule" />
}
