import { useId, useRef, useState } from 'react'
import { POSTER_TYPES, uploadEventPoster } from './posterUpload'

/**
 * The event poster: upload a photo from this device to Cloudinary, or paste a link.
 * Not a <label> like the other fields, because it holds buttons.
 */
export default function PosterField({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [broken, setBroken] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const id = useId()

  async function upload(files: FileList | null) {
    const file = files?.[0]
    if (picker.current) picker.current.value = ''
    if (!file) return
    setUploading(true)
    setError('')
    try {
      onChange(await uploadEventPoster(file))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The upload failed. Try again.')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="cx-field is-wide cx-poster" role="group" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`}>Poster image (optional)</span>
      <div className="cx-poster-row">
        {value && broken !== value
          ? <img className="cx-poster-preview" src={value} alt="Poster preview" onError={() => setBroken(value)} />
          : <div className="cx-poster-preview is-empty">{value ? 'This link does not show an image' : 'No poster yet'}</div>}
        <div className="cx-poster-controls">
          <input ref={picker} type="file" accept={POSTER_TYPES.join(',')} hidden onChange={(e) => void upload(e.target.files)} />
          <div className="cx-poster-buttons">
            <button type="button" className="cx-btn is-primary" disabled={uploading} onClick={() => picker.current?.click()}>
              {uploading ? 'Uploading…' : value ? 'Replace photo' : 'Upload photo'}
            </button>
            {value && <button type="button" className="cx-btn is-ghost" disabled={uploading} onClick={() => { onChange(''); setError('') }}>Remove</button>}
          </div>
          <input className="cx-input" value={value} onChange={(e) => onChange(e.target.value.trim())} disabled={uploading}
            placeholder="or paste an https link to an image" aria-label="Poster image link" aria-describedby={`${id}-hint`} />
          {error && <p className="cx-poster-error" role="alert">{error}</p>}
        </div>
      </div>
      <small id={`${id}-hint`}>Choose a single JPG, PNG or WebP photo up to 10 MB and 25 megapixels. The server checks the photo and stores a WebP copy on Cloudinary.</small>
    </div>
  )
}
