export function BrandLogo({ size = 'md', showWordmark = true, dark = false }) {
  void dark
  const heights = size === 'sm' ? 34 : size === 'lg' ? 64 : 46
  const iconWidth = Math.round(heights * 1.1)

  return (
    <div className="brand-logo" style={{ display:'inline-flex', alignItems:'center', lineHeight:0 }}>
      {showWordmark ? (
        <>
          <img className="brand-logo__wordmark brand-logo__wordmark--light" src="/assets/brand/surgimetrics-horizontal-verde.svg" alt="SurgiMetrics" style={{ width:'auto', height:heights, objectFit:'contain', display:'block' }} />
          <img className="brand-logo__wordmark brand-logo__wordmark--dark" src="/assets/brand/surgimetrics-horizontal-off-white.svg" alt="SurgiMetrics" aria-hidden="true" style={{ width:'auto', height:heights, objectFit:'contain', display:'none' }} />
        </>
      ) : (
        <div style={{ width:iconWidth, height:heights, overflow:'hidden', display:'inline-flex', alignItems:'center' }}>
          <img className="brand-logo__symbol brand-logo__symbol--light" src="/assets/brand/surgimetrics-simbolo-verde.svg" alt="SurgiMetrics" style={{ width:'auto', height:heights, objectFit:'contain', display:'block' }} />
          <img className="brand-logo__symbol brand-logo__symbol--dark" src="/assets/brand/surgimetrics-simbolo-off-white.svg" alt="SurgiMetrics" aria-hidden="true" style={{ width:'auto', height:heights, objectFit:'contain', display:'none' }} />
        </div>
      )}
    </div>
  )
}
