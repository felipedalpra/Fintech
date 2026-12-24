export function BrandIcon({ name }) {
  const url = `url(/assets/brand/icones/icone-${name}.svg)`
  return <span className="lp-icon" aria-hidden="true" style={{ maskImage:url, WebkitMaskImage:url }} />
}
