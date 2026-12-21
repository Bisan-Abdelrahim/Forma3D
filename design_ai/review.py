"""Additional explicit checks added following the first visual audit."""
import math,re
def explicit_checks(prompt,inspection):
    errors=[]
    if not inspection.get('parts'):return errors
    parts=list(inspection['parts'].values())
    query=prompt.lower()
    if len(parts)==1:
        piece=parts[0]
        w,d,h=piece['dimensions']
        if ('solid bottom' in query or 'closed bottom' in query) and (piece['holes'] or not piece['recesses']):
            errors.append('No enclosed recess with a continuous floor detected. Check cut start and floor thickness.')
        if any(k in query for k in ('rounded corners','rounded edges')) and not piece['curved_edges']:
            errors.append('No curved edge in final solid.')
        if re.search(r'solid cylind(?:er|rical)',query) and (abs(w-d)>.1 or not math.isclose(piece['volume'],math.pi*w*d*h/4,rel_tol=.01)):
            errors.append('Expected volume of a full round cylinder.')
        if ('without holes' in query or 'no holes' in query) and piece['holes']:
            errors.append('Vertical through opening detected.')
    if 'cable' in query and 'organize' in query:
        # A plain straight post does not establish that a cable can be retained.
        if not any(p['curved_edges'] or p['recesses'] or p['holes'] for p in parts):
            errors.append('No measured cable retention feature. Check manually for hooks or notches.')
    return errors
