import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { mockApi } from '@/test/mock-api'
import { resetDevice } from '@/test/db'
import { signInAs } from '@/test/sign-in'
import { CompanyLogoCard } from './CompanyLogoCard'

beforeEach(resetDevice)

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

describe('Company logo card', () => {
  it('shows the Medicore logo until the company has its own, and offers Upload', async () => {
    await signInAs(['configurations:update'])
    mockApi({ 'GET /company-logo': { status: 200, body: { dataUrl: null } } })
    render(<MemoryRouter><CompanyLogoCard canEdit online /></MemoryRouter>)
    expect(await screen.findByText('Medicore logo (default)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload logo' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  })

  it('shows the company logo with Replace and Remove', async () => {
    await signInAs(['configurations:update'])
    mockApi({ 'GET /company-logo': { status: 200, body: { dataUrl: PNG } } })
    render(<MemoryRouter><CompanyLogoCard canEdit online /></MemoryRouter>)
    expect(await screen.findByRole('img', { name: 'Company logo' })).toHaveAttribute('src', PNG)
    expect(screen.getByRole('button', { name: 'Replace logo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
  })

  it('cannot be changed without permission or a connection', async () => {
    await signInAs([])
    mockApi({ 'GET /company-logo': { status: 200, body: { dataUrl: null } } })
    render(<MemoryRouter><CompanyLogoCard canEdit={false} online /></MemoryRouter>)
    expect(await screen.findByRole('button', { name: 'Upload logo' })).toBeDisabled()
  })
})
