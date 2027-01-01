import json, math
fb=json.load(open('/tmp/footbridge.geojson'))['features']
coords=json.load(open('/home/hatch/workspace/hk-rail-focus/tools/station-coords.json'))
routes={'eal-huh-tap':'Hung Hom','tcl-tuc-hok':'Tung Chung','twl-tsw-jor':'Tsuen Wan','ktl-tik-skm':'Tiu Keng Leng','isl-chw-adm':'Chai Wan'}
for rid,first in routes.items():
    lat0,lon0=coords[first]; kx=111320*math.cos(math.radians(lat0)); ky=110540
    align=json.load(open(f'/home/hatch/workspace/hk-rail-focus/data/align-{rid}.json'))
    pts=[(p[0],p[1]) for p in align['points']]
    cum=[0]
    for i in range(1,len(pts)): cum.append(cum[-1]+math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]))
    def nearest(x,y):
        best=(1e18,0)
        for i in range(len(pts)-1):
            ax,ay=pts[i]; dx,dy=pts[i+1][0]-ax,pts[i+1][1]-ay; l2=dx*dx+dy*dy or 1
            t=max(0,min(1,((x-ax)*dx+(y-ay)*dy)/l2)); d=math.hypot(x-(ax+dx*t),y-(ay+dy*t))
            if d<best[0]: best=(d,cum[i]+math.sqrt(l2)*t)
        return best
    out=[]
    for f in fb:
        g=f['geometry']; ring=g['coordinates'][0] if g['type']=='Polygon' else g['coordinates'][0][0]
        xy=[((lon-lon0)*kx,(lat-lat0)*ky) for lon,lat,*_ in ring]
        cx=sum(p[0] for p in xy)/len(xy); cy=sum(p[1] for p in xy)/len(xy)
        d,s=nearest(cx,cy)
        if d>260: continue
        # principal axis
        sxx=sum((p[0]-cx)**2 for p in xy); syy=sum((p[1]-cy)**2 for p in xy); sxy=sum((p[0]-cx)*(p[1]-cy) for p in xy)
        ang=0.5*math.atan2(2*sxy,sxx-syy)
        us=[(p[0]-cx)*math.cos(ang)+(p[1]-cy)*math.sin(ang) for p in xy]
        vs=[-(p[0]-cx)*math.sin(ang)+(p[1]-cy)*math.cos(ang) for p in xy]
        length=max(us)-min(us); width=max(vs)-min(vs)
        if length<width: ang+=math.pi/2; length,width=width,length
        out.append([round(cx),round(cy),round(max(6,length)),round(max(2.5,min(8,width)),1),round(ang,3),round(s),f['properties'].get('STR_NO',''),'hyd-footbridge'])
    osm=json.load(open(f'/home/hatch/workspace/hk-rail-focus/data/osm-{rid}.json'))
    osm['structures']=out
    osm['structuresSource']='Footbridge polygons: Highways Department via CSDI/DATA.GOV.HK (official). Road-crossing bridges, rail viaducts and tunnels: OpenStreetMap bridge/tunnel tags (not official).'
    json.dump(osm,open(f'/home/hatch/workspace/hk-rail-focus/data/osm-{rid}.json','w'),ensure_ascii=False,separators=(',',':'))
    print(rid,len(out))
