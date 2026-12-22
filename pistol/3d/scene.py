"""3D-анимация пистолета. python scene.py OUT [--w 1080] [--spp 24] [--frames 0,30,60 | --part i/n] [--fps 30] [--device auto|gpu|cpu]
Ось X — к дулу, Z — вверх, камера со стороны -Y. Упрощённая учебная схема, размеры условные."""
import bpy, bmesh, math, json, os, sys, argparse
from mathutils import Vector, Matrix
from bpy_extras.object_utils import world_to_camera_view
ap=argparse.ArgumentParser();ap.add_argument('out');ap.add_argument('--w',type=int,default=1080);ap.add_argument('--spp',type=int,default=24)
ap.add_argument('--frames');ap.add_argument('--part',default='0/1');ap.add_argument('--fps',type=int,default=30);ap.add_argument('--labels',action='store_true')
ap.add_argument('--device',choices=('auto','gpu','cpu'),default='auto')
A=ap.parse_args();DUR=20.6
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene;col=sc.collection

# ---------- материалы ----------
def mat(name,c,metal=1,rough=.35,emit=0,bump=0,alpha=1,coat=0):
    m=bpy.data.materials.new(name);m.use_nodes=True;n=m.node_tree;b=n.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value=(*c,1);b.inputs['Metallic'].default_value=metal;b.inputs['Roughness'].default_value=rough;b.inputs['Alpha'].default_value=alpha
    b.inputs['Coat Weight'].default_value=coat
    if emit:b.inputs['Emission Color'].default_value=(*c,1);b.inputs['Emission Strength'].default_value=emit
    if bump:
        t=n.nodes.new('ShaderNodeTexNoise');t.inputs['Scale'].default_value=bump;k=n.nodes.new('ShaderNodeBump');k.inputs['Strength'].default_value=.12;k.inputs['Distance'].default_value=.02
        tc=n.nodes.new('ShaderNodeTexCoord');n.links.new(tc.outputs['Object'],t.inputs['Vector']);n.links.new(t.outputs['Fac'],k.inputs['Height']);n.links.new(k.outputs['Normal'],b.inputs['Normal'])
    return m
M=dict(slide=mat('slide',(.20,.22,.26),1,.30,bump=60),frame=mat('frame',(.075,.085,.105),.6,.42,bump=90),
 steel=mat('steel',(.62,.64,.68),1,.22),magm=mat('magm',(.16,.18,.22),.9,.4),dark=mat('dark',(.02,.022,.027),.3,.5),
 cutS=mat('cutS',(.11,.20,.36),.25,.45),cutF=mat('cutF',(.05,.065,.095),.1,.55),cutB=mat('cutB',(.72,.76,.82),.5,.35),cutM=mat('cutM',(.33,.38,.46),.3,.45),
 brass=mat('brass',(.86,.58,.18),1,.22),cutBr=mat('cutBr',(.95,.68,.25),.6,.35),copper=mat('copper',(.78,.33,.16),1,.25),primer=mat('primer',(.8,.8,.82),1,.25),
 powder=mat('powder',(.05,.055,.05),0,.6),spring=mat('spring',(.25,.55,.95),.75,.25),spring2=mat('spring2',(.75,.78,.82),1,.25),
 hammer=mat('hammer',(.80,.07,.05),.35,.3,coat=.5),pin=mat('pin',(.95,.95,.97),1,.15),trig=mat('trig',(.95,.42,.03),.3,.3,coat=.5),
 sear=mat('sear',(.05,.65,.28),.3,.3,coat=.5),grip=mat('grip',(.055,.03,.018),0,.5,bump=25))
def emitmat(name,c1,c2,s):
    m=bpy.data.materials.new(name);m.use_nodes=True;n=m.node_tree;n.nodes.clear();o=n.nodes.new('ShaderNodeOutputMaterial');e=n.nodes.new('ShaderNodeEmission')
    t=n.nodes.new('ShaderNodeTexNoise');t.inputs['Scale'].default_value=3.2;t.noise_dimensions='4D';r=n.nodes.new('ShaderNodeValToRGB');r.color_ramp.elements[0].color=(*c1,1);r.color_ramp.elements[1].color=(*c2,1);r.color_ramp.elements[0].position=.35;r.color_ramp.elements[1].position=.62
    tc=n.nodes.new('ShaderNodeTexCoord');n.links.new(tc.outputs['Object'],t.inputs['Vector']);n.links.new(t.outputs['Fac'],r.inputs['Fac']);n.links.new(r.outputs['Color'],e.inputs['Color']);e.inputs['Strength'].default_value=s
    x=n.nodes.new('ShaderNodeMixShader');tr=n.nodes.new('ShaderNodeBsdfTransparent');n.links.new(tr.outputs[0],x.inputs[1]);n.links.new(e.outputs[0],x.inputs[2]);n.links.new(x.outputs[0],o.inputs['Surface'])
    return m,x.inputs[0],t.inputs['W']
GAS,gasA,gasW=emitmat('gas',(1,.05,0),(1,.24,.002),1.3)
FLA,flaA,flaW=emitmat('flash',(1,.12,0),(1,.36,.01),2.4)

# ---------- геометрия ----------
def obj(name,me,m=None,parent=None):
    o=bpy.data.objects.new(name,me);col.objects.link(o)
    if m and not me.materials:me.materials.append(m)
    if parent:o.parent=parent
    return o
def empty(n,p=(0,0,0),parent=None):
    o=bpy.data.objects.new(n,None);col.objects.link(o);o.location=p
    if parent:o.parent=parent
    return o
def fin(bm,name,bev=0,seg=3):
    bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=1e-6);bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    if bev:
        ed=[e for e in bm.edges if len(e.link_faces)==2 and e.calc_face_angle(0)>.6]
        bmesh.ops.bevel(bm,geom=ed,offset=bev,segments=seg,profile=.5,affect='EDGES',clamp_overlap=True)
    me=bpy.data.meshes.new(name);bm.to_mesh(me);bm.free();return me
def prism(pts,y0,y1,name='p',bev=0,seg=3):
    bm=bmesh.new();a=[bm.verts.new((x,y0,z)) for x,z in pts];b=[bm.verts.new((x,y1,z)) for x,z in pts];n=len(pts)
    bm.faces.new(a);bm.faces.new(b[::-1])
    for i in range(n):bm.faces.new((a[i],b[i],b[(i+1)%n],a[(i+1)%n]))
    return fin(bm,name,bev,seg)
def boxm(x0,x1,y0,y1,z0,z1,bev=0):return prism([(x0,z0),(x1,z0),(x1,z1),(x0,z1)],y0,y1,'b',bev)
def lathe(prof,name='l',n=56,a0=0,a1=2*math.pi):
    """prof: [(x,r)] вокруг оси X"""
    bm=bmesh.new();full=a1-a0>6.28;k=n if full else n+1;rings=[]
    for x,r in prof:
        if r<1e-6:rings.append([bm.verts.new((x,0,0))]);continue
        rings.append([bm.verts.new((x,r*math.cos(a0+(a1-a0)*i/n),r*math.sin(a0+(a1-a0)*i/n))) for i in range(k)])
    for p,q in zip(rings,rings[1:]):
        for i in range(n):
            j=(i+1)%k
            f=[p[i%len(p)],p[j%len(p)],q[j%len(q)],q[i%len(q)]];f=list(dict.fromkeys(f))
            if len(f)>2:bm.faces.new(f)
    return fin(bm,name)
def cyl(x0,x1,r,n=48):return lathe([(x0,0),(x0,r),(x1,r),(x1,0)],'c',n)
def move(me,loc=(0,0,0),rot=0,axis='Y'):me.transform(Matrix.Translation(loc)@Matrix.Rotation(rot,4,axis));return me
def boolean(me,cutters,op='DIFFERENCE',cm=None):
    o=obj('t',me)
    for c in cutters:
        c2=c.copy()
        if cm:c2.materials.clear();c2.materials.append(cm)
        co=obj('tc',c2);md=o.modifiers.new('b','BOOLEAN');md.object=co;md.operation=op;md.solver='EXACT';md.material_mode='TRANSFER'
        r=bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()));o.modifiers.clear();o.data=r;bpy.data.objects.remove(co)
    r=o.data;bpy.data.objects.remove(o)
    b=bmesh.new();b.from_mesh(r);bad=sum(len(e.link_faces)!=2 for e in b.edges);v=b.calc_volume();b.free()
    if bad or v<=0:print('BADMESH',me.name,'edges',bad,'vol',round(v,3))
    return r
def smooth(o,ang=.55):
    me=o.data
    for p in me.polygons:p.use_smooth=True
    bm=bmesh.new();bm.from_mesh(me)
    for e in bm.edges:e.smooth=not(len(e.link_faces)==2 and e.calc_face_angle(0)>ang)
    bm.to_mesh(me);bm.free()
near=[] # ближняя половина корпуса
HB=lambda y0,y1:boxm(-20,20,y0,y1,-20,20)
def split(name,me,m,cut,parent=None):
    me.materials.clear();me.materials.append(m)
    far=boolean(me.copy(),[HB(-20,0)],cm=cut);nr=boolean(me.copy(),[HB(0,20)],cm=cut)
    o=obj(name,far,parent=parent);smooth(o)
    h=empty(name+'_off',parent=parent);k=obj(name+'_near',nr,parent=h);smooth(k);near.append(h);return o

slideE=empty('slideE');magE=empty('magE')
# затвор
bm=prism([(2.86,-.68),(9.2,-.68),(9.2,.62),(2.86,.62)],-.47,.47,'slide',.09,4)
serr=[boxm(3.0+i*.17,3.08+i*.17,s*.43-.06*(s<0),s*.43+.06*(s>0),-.22,.5) for i in range(6) for s in(-1,1)]
bm=boolean(bm,[boxm(2.5,4.45,-.32,.32,-.9,-.32),boxm(4.38,9.0,-.33,.33,-.9,.01),cyl(4.37,9.5,.30),cyl(2.5,5,.055),cyl(3.25,4.12,.125),boxm(4.385,5.75,-.7,.12,.12,1)]+serr)
split('slide',bm,M['slide'],M['cutS'],slideE)
split('sightF',prism([(8.7,.6),(9.0,.6),(8.95,.78),(8.85,.78)],-.05,.05,'s',.01),M['dark'],M['cutS'],slideE)
split('sightR',boolean(prism([(2.98,.6),(3.35,.6),(3.25,.8),(3.0,.8)],-.24,.24,'s',.015),[boxm(2.9,3.4,-.06,.06,.7,.9)]),M['dark'],M['cutS'],slideE)
# выбрасыватель
smooth(obj('extr',prism([(3.75,.27),(4.62,.27),(4.62,.14),(4.52,.14),(4.44,.2),(3.75,.2)],-.05,.05,'e',.012),M['trig'],slideE))
# ствол с нарезами
br=cyl(4.42,9.24,.29,64)
br=boolean(br,[cyl(4.3,9.5,.17,60),cyl(4.3,5.24,.192),move(cyl(-1.2,.5,.2),(4.55,0,-.06),-.42)])
split('barrel',br,M['steel'],M['cutB'])
def sweep(pts,r,name,m,parent=None,closed=False,sides=10,keys=None):
    """труба вдоль точек; keys — вторая форма для shape key"""
    def tube(P):
        out=[];up=Vector((0,0,1))
        for i,p in enumerate(P):
            t=(P[min(i+1,len(P)-1)]-P[max(i-1,0)]).normalized();a=t.orthogonal().normalized() if i==0 else (tube.a-t*tube.a.dot(t)).normalized();tube.a=a;b=t.cross(a)
            out+=[p+(a*math.cos(2*math.pi*k/sides)+b*math.sin(2*math.pi*k/sides))*r for k in range(sides)]
        return out
    V=tube(pts);F=[(i*sides+k,i*sides+(k+1)%sides,(i+1)*sides+(k+1)%sides,(i+1)*sides+k) for i in range(len(pts)-1) for k in range(sides)]
    F+=[tuple(range(sides)),tuple((len(pts)-1)*sides+k for k in range(sides))]
    me=bpy.data.meshes.new(name);me.from_pydata(V,[],F);o=obj(name,me,m,parent)
    for p in me.polygons:p.use_smooth=True
    if keys:
        o.shape_key_add(name='a');s=o.shape_key_add(name='b');W=tube(keys)
        for i,v in enumerate(W):s.data[i].co=v
    return o
def helix(p0,p1,R,turns,Ry=None,n=18):
    p0,p1=Vector(p0),Vector(p1);d=p1-p0;u=d.normalized();s=Vector((0,1,0));w=u.cross(s);N=int(turns*n);out=[]
    for i in range(N+1):
        t=i/N;c=t*turns;e=min(1,c/1.0,(turns-c)/1.0);c2=2*math.pi*c
        out.append(p0+d*t+s*math.cos(c2)*(Ry or R)+w*math.sin(c2)*R)
    return out
for k in range(4): # видимые витки нарезов на дальней стенке
    P=[Vector((5.35+3.85*i/60,.168*math.sin(a),.168*math.cos(a))) for i in range(61) for a in [k*math.pi/2+i/60*5.2]]
    run=[]
    for p in P+[None]:
        if p is not None and p.y>.01:run.append(p);continue
        if len(run)>3:sweep(run,.014,'rif',M['dark'],sides=6)
        run=[]
# рамка
fr=prism([(2.05,-.62),(2.3,-.72),(4.3,-.7),(9.05,-.7),(9.05,-1.12),(7.1,-1.2),(5.05,-1.25),(4.92,-1.55),(4.12,-5.0),(1.62,-5.0),(1.72,-4.6),(2.28,-1.75),(2.2,-1.25),(1.85,-.8)],-.46,.46,'frame',.10,4)
G=[(7.05,-1.12),(7.0,-1.75),(6.75,-2.15),(6.3,-2.36),(5.6,-2.38),(5.0,-2.3),(4.72,-2.25)];Gi=[(4.76,-2.06),(5.1,-2.12),(5.6,-2.2),(6.22,-2.18),(6.6,-2.02),(6.82,-1.7),(6.86,-1.12)]
wx=lambda z,x:x+(z+.66)*.2
well=prism([(wx(0,3.16),0),(wx(0,4.74),0),(wx(-6,4.74),-6),(wx(-6,3.16),-6)],-.29,.29,'well')
fire=boxm(2.35,3.3,-.2,.2,-1.75,0);tr=boxm(4.4,6.1,-.2,.2,-1.6,-.6);rod=boxm(5.9,8.95,-.2,.2,-.9,0)
ms=prism([(2.3,-1.2),(2.85,-1.2),(2.55,-3.5),(2.0,-3.5)],-.2,.2)
fr=boolean(fr,[well,fire,tr,rod,ms]);split('frame',fr,M['frame'],M['cutF'])
split('guard',prism(G+Gi,-.17,.17,'guard',.045,3),M['frame'],M['cutF'])
split('lug',prism([(5.3,-.27),(5.9,-.27),(5.9,-.72),(5.45,-.72)],-.25,.25,'lug',.02),M['steel'],M['cutB'])
# щёчка рукоятки
gp=prism([(2.42,-1.95),(4.72,-1.8),(4.05,-4.75),(1.9,-4.75)],-.56,.56,'grip',.07,4)
gp=boolean(gp,[boxm(-9,9,-.44,.44,-9,9)]+[move(boxm(-3,3,s*.56-.018,s*.56+.018,-.018,.018),(3.3,0,-3.3+i*.2),a) for s in(-1,1) for a in(.6,-.6) for i in range(-9,10)])
split('grip',gp,M['grip'],M['cutF'])
# магазин
mg=prism([(wx(-.62,3.2),-.62),(wx(-.62,4.7),-.62),(wx(-4.95,4.7),-4.95),(wx(-4.95,3.2),-4.95)],-.27,.27,'mag',.03)
mi=prism([(wx(0,3.27),0),(wx(0,4.63),0),(wx(-4.88,4.63),-4.88),(wx(-4.88,3.27),-4.88)],-.21,.21)
split('mag',boolean(mg,[mi]),M['magm'],M['cutM'],magE)
split('magbase',prism([(wx(-4.95,3.05),-4.95),(wx(-4.95,4.95),-4.95),(wx(-5.18,4.95),-5.18),(wx(-5.18,3.05),-5.18)],-.42,.42,'mb',.05),M['dark'],M['cutF'],magE)
follow=obj('follower',prism([(3.3,.0),(4.58,.0),(4.52,-.14),(3.3,-.14)],-.19,.19,'fol',.03),M['hammer'],magE)
# патроны. донце в x=0
CASE=[(0,0),(0,.17),(.012,.182),(.055,.182),(.07,.155),(.115,.155),(.15,.18),(.82,.178)]
def bullet(parent=None):
    o=obj('bullet',lathe([(.62,0),(.62,.158),(.82,.166),(.9,.166),(1.03,.15),(1.14,.118),(1.22,.075),(1.265,.03),(1.275,0)],'bul'),M['copper'],parent);smooth(o);return o
def cart(cut=False,parent=None):
    e=empty('cart',parent=parent)
    if cut:
        me=lathe(CASE+[(.82,.158),(.2,.150),(.16,.12),(.16,0)],'case');me.materials.append(M['brass'])
        c=obj('case',boolean(boolean(me,[cyl(-.1,.09,.075)]),[HB(-20,0)],cm=M['cutBr']),parent=e)
    else:c=obj('case',lathe(CASE+[(.82,0)],'case'),M['brass'],e)
    smooth(c);p=obj('primer',cyl(-.002,.085,.073),M['primer'],e);smooth(p);return e
A1=cart(True);A1b=bullet(A1);A2=cart(True);A2b=bullet(A2)
import random;random.seed(4)
def grains(parent):
    bm=bmesh.new()
    for _ in range(260):
        x=random.uniform(.19,.6);a=random.uniform(0,math.pi);r=.13*random.random()**.5
        bmesh.ops.create_icosphere(bm,subdivisions=1,radius=random.uniform(.014,.021),matrix=Matrix.Translation((x,r*math.sin(a)-.012,r*math.cos(a))))
    o=obj('powder',fin(bm,'pw'),M['powder'],parent);return o
P1=grains(A1);P2=grains(A2)
stack=[];
for i in range(5):
    e=cart(False,magE);bullet(e);stack.append(e)
# пружины
def spr(name,a0,a1,b1,R,turns,r,m,parent=None,Ry=None,b0=None):return sweep(helix(a0,a1,R,turns,Ry),r,name,m,parent,keys=helix(b0 or a0,b1,R,turns,Ry),sides=8)
recoil=spr('recoil',(5.92,0,-.49),(8.98,0,-.49),(7.48,0,-.49),.135,19,.025,M['spring'])
smooth(obj('rod',move(cyl(5.9,8.6,.055),(0,0,-.49)),M['steel']))
magS=spr('magspring',(wx(-4.85,3.95),0,-4.85),(3.9,0,-.7),(wx(-2.6,3.95),0,-2.6),.5,9,.03,M['spring2'],magE,Ry=.17)
main=spr('main',(2.28,0,-3.35),(2.5,0,-1.3),(2.46,0,-1.62),.12,13,.024,M['spring2'])
pinE=empty('pinE',parent=slideE)
smooth(obj('pin',lathe([(2.84,0),(2.84,.05),(3.72,.05),(3.72,.115),(3.86,.115),(3.86,.05),(4.30,.05),(4.37,.028),(4.375,0)],'pin'),M['pin'],pinE))
pinS=spr('pinspring',(3.88,0,0),(4.12,0,0),(4.12,0,0),.085,5,.014,M['spring'],slideE,b0=(3.96,0,0))
# курок, шептало, спуск
hamE=empty('hamE',(2.55,0,-.95));smooth(obj('hammer',prism([(-.17,-.2),(.12,-.24),(.2,-.08),(.13,.1),(.12,.62),(.28,.8),(.28,1.02),(.05,1.1),(-.22,1.13),(-.27,1.02),(-.08,.85),(-.12,.2)],-.11,.11,'ham',.03),M['hammer'],hamE))
def pinhead(p,r=.07,y=-.14):
    o=obj('ax',move(cyl(-.02,.28,r),(0,0,0),math.pi/2,'Z'),M['steel'],p);o.location=(0,y,0);smooth(o)
pinhead(hamE)
searE=empty('searE',(2.92,0,-1.48));smooth(obj('sear',prism([(-.1,-.1),(.08,-.1),(.1,.06),(.03,.36),(-.2,.42),(-.23,.33),(-.1,.24)],-.1,.1,'sear',.02),M['sear'],searE));pinhead(searE,.05)
trE=empty('trE',(5.55,0,-.92));smooth(obj('trigger',prism([(-.16,.1),(.16,.1),(.2,-.25),(.1,-.6),(.16,-.95),(.3,-1.15),(.14,-1.2),(-.06,-1.0),(-.16,-.6),(-.18,-.2)],-.13,.13,'trg',.045),M['trig'],trE));pinhead(trE,.06)
barE=empty('barE');smooth(obj('bar',prism([(2.86,-1.12),(3.1,-1.2),(5.5,-1.2),(5.5,-1.31),(3.05,-1.31),(2.86,-1.3)],-.40,-.33,'bar',.015),M['trig'],barE))
obj('barpin',move(cyl(0,.45,.045),(5.46,-.42,-1.255),math.pi/2,'Z'),M['steel'],barE)
# газ и вспышка
gasO=obj('gas',cyl(0,1,.16,32),GAS);gasC=obj('gasC',cyl(.2,.8,.14,32),GAS);spark=obj('spark',lathe([(0,.02),(.05,.07),(.2,.09),(.34,.04),(.4,0)],'sp',24),FLA)
bm=bmesh.new()
for i in range(11):
    a=i*2.4;L=.5+(i*7%5)*.13;d=Vector((1.3,math.cos(a)*(.25+i%3*.28),math.sin(a)*(.25+i%3*.28))).normalized()
    m4=d.to_track_quat('Z','Y').to_matrix().to_4x4();bmesh.ops.create_cone(bm,segments=12,radius1=.13,radius2=.0,depth=L*1.5,matrix=Matrix.Translation(d*L*.75)@m4)
bmesh.ops.create_icosphere(bm,subdivisions=3,radius=.16);flash=obj('flash',fin(bm,'fl'),FLA)
gl=bpy.data.lights.new('gl','POINT');gl.color=(1,.5,.15);gl.shadow_soft_size=.2;glO=obj('gl',gl) if False else bpy.data.objects.new('gl',gl);col.objects.link(glO)
for o in(gasO,gasC,spark,flash):o.visible_shadow=False

# ---------- свет, фон, камера ----------
w=bpy.data.worlds.new('w');sc.world=w;w.use_nodes=True;w.node_tree.nodes['Background'].inputs[0].default_value=(.035,.05,.085,1);w.node_tree.nodes['Background'].inputs[1].default_value=.7
def area(p,t,size,e,c=(1,1,1),sy=None):
    l=bpy.data.lights.new('a','AREA');l.size=size;l.energy=e;l.color=c
    if sy:l.shape='RECTANGLE';l.size_y=sy
    o=bpy.data.objects.new('a',l);col.objects.link(o);o.location=p;o.rotation_euler=(Vector(t)-Vector(p)).to_track_quat('-Z','Y').to_euler();o.visible_camera=False
area((1,-9,7),(5,0,-1),5,1300,(1,.96,.9));area((12,-6,2),(5,0,-1),4,700,(.6,.78,1));area((5,5,6),(5,0,0),7,900,(.55,.72,1),1.5);area((4,-8,-6),(4,0,-2),5,220,(1,.7,.45))
bg=bpy.data.materials.new('bg');bg.use_nodes=True;n=bg.node_tree;b=n.nodes.new('ShaderNodeEmission')
g=n.nodes.new('ShaderNodeTexGradient');g.gradient_type='SPHERICAL';mp=n.nodes.new('ShaderNodeMapping');mp.inputs['Scale'].default_value=(.06,.06,.06);tc=n.nodes.new('ShaderNodeTexCoord');r=n.nodes.new('ShaderNodeValToRGB');r.color_ramp.interpolation='EASE';r.color_ramp.elements[0].color=(.004,.006,.013,1);r.color_ramp.elements[1].color=(.016,.030,.062,1)
n.links.new(tc.outputs['Object'],mp.inputs[0]);n.links.new(mp.outputs[0],g.inputs[0]);n.links.new(g.outputs['Color'],r.inputs[0]);n.links.new(r.outputs[0],b.inputs['Color']);n.links.new(b.outputs[0],n.nodes['Material Output'].inputs['Surface'])
bpy.ops.mesh.primitive_plane_add(size=80,location=(5,6,-1),rotation=(math.pi/2,0,0));bpy.context.object.data.materials.append(bg)
cam=bpy.data.cameras.new('c');camO=bpy.data.objects.new('c',cam);col.objects.link(camO);sc.camera=camO;cam.sensor_fit='HORIZONTAL';cam.sensor_width=36;cam.lens=62
cam.dof.use_dof=True;cam.dof.aperture_fstop=1.1

# ---------- анимация (секунды — по голосу) ----------
cl=lambda v:max(0,min(1,v))
def R(t,a,b):x=cl((t-a)/(b-a));return x*x*(3-2*x)
def lin(t,a,b):return cl((t-a)/(b-a))
mix=lambda a,b,k:a+(b-a)*k
def path(K,t):
    if t<=K[0][0]:return K[0][1]
    for (a,u),(b,v) in zip(K,K[1:]):
        if t<=b:
            k=R(t,a,b);return tuple(mix(p,q,k) for p,q in zip(u,v))
    return K[-1][1]
# камера: цель x,z ; дистанция ; азимут ; высота (град)
CAM=[(0,(5.4,-1.9,14.6,-34,12)),(1.25,(5.4,-1.9,14.4,-10,8)),(2.0,(3.9,-2.9,11.5,8,6)),(3.35,(3.9,-2.2,9.5,12,8)),(3.9,(4.8,-1.0,13,4,8)),(5.1,(4.5,-.9,12,-4,8)),
 (5.7,(4.1,-1.35,8.8,-12,6)),(6.6,(3.5,-1.0,7.4,-8,5)),(7.6,(3.8,-.3,5.6,-4,5)),(8.4,(4.7,-.1,4.1,-2,5)),(9.3,(5.1,-.1,4.4,0,5)),(10.3,(7.6,-.2,7.2,9,6)),(10.95,(6.6,-.6,13.5,12,8)),
 (12,(4.4,-.3,11,6,9)),(13.3,(4.2,-.5,10.5,-4,9)),(14.2,(4.4,-.7,10,-6,8)),(15.5,(4.8,-.9,11.5,-2,8)),(16,(5.5,-1.6,14.8,0,7)),(17.3,(5.4,-1.8,14.8,-6,8)),(20.6,(5.4,-1.9,14.8,-32,12))]
FEED=[(0,(3.30,-.50,0)),(.35,(3.62,-.40,9)),(.7,(4.02,-.16,9)),(.88,(4.25,-.03,2)),(1,(4.38,0,0))]
HF=0;HC=66 # угол курка: спущен/взведён
def state(t):
    s={}
    # быстрый повтор цикла: 15.9–17.0
    q=t-15.95
    s['open']=R(t,.75,1.5)*(1-R(t,17.55,18.5))
    s['mag']=(1-R(t,1.15,2.05)) if t>.9 else 0
    if t<=.9:s['mag']=0
    elif t<1.15:s['mag']=R(t,.9,1.15)
    back=R(t,3.6,4.2);fw=R(t,4.5,5.0)
    rec=R(t,11.05,11.95);ret=R(t,13.6,14.9);r2=R(q,.2,.32);f2=R(q,.42,.62)
    s['d']=1.5*(back*(1-fw)+rec*(1-ret)+r2*(1-f2))
    fall1=lin(t,6.95,7.25)**2;fall2=lin(q,.08,.14)
    h=back*(1-fall1)+cl(rec*1.25)*(1-fall2)+cl(r2*1.25);s['ham']=mix(HF,HC,h)
    s['trig']=R(t,5.5,6.8)*(1-R(t,14.95,15.35))+R(q,-.12,.08)*(1-R(q,.8,1.1))
    s['sear']=R(t,6.5,6.95)*(1-R(t,11.4,11.9))+R(q,.02,.08)*(1-R(q,.3,.4))
    s['pin']=lin(t,7.22,7.34)*(1-R(t,8.4,8.9))+lin(q,.13,.15)*(1-R(q,.17,.25))
    return s,q
def feed(k):return path(FEED,k)
def put(o,x,z,rot=0,y=0):o.location=(x,y,z);o.rotation_euler=(0,-math.radians(rot),0)
def show(o,v):
    for k in [o]+list(o.children_recursive):k.hide_render=not v
def apply(t):
    s,q=state(t);d=s['d'];slideE.location.x=-d;recoil.data.shape_keys.key_blocks['b'].value=d/1.5
    mv=s['mag']*5.2;magE.location=(-mv*.2,0,-mv)
    hamE.rotation_euler=(0,-math.radians(s['ham']),0);main.data.shape_keys.key_blocks['b'].value=s['ham']/HC
    searE.rotation_euler=(0,math.radians(20*s['sear']),0);trE.rotation_euler=(0,math.radians(17*s['trig']),0);barE.location.x=-.1*s['trig']
    pinE.location.x=.1*s['pin'];pinS.data.shape_keys.key_blocks['b'].value=s['pin']
    # магазин: сколько мест занято
    k1=R(t,4.5,5.0);k2=R(t,13.6,14.9);k3=R(q,.42,.62)
    lift=lin(t,4.95,5.2)+lin(t,14.8,15.1)+lin(q,.6,.75);dip=.55*(1-R(t,2.3,3.1))*(1 if t>1.1 else 0)
    for i,e in enumerate(stack): # i=0 — второй сверху
        lev=i+1-lift+dip;z=-.5-.375*lev;put(e,3.30-.075*lev,z);show(e,not(i==0 and q>=.42))
    lev=6-lift+dip;fz=-.5-.375*lev+.19;put(follow,-.075*lev,fz)
    magS.data.shape_keys.key_blocks['b'].value=cl((fz-.14+.7)/(-2.6+.7))
    # патрон №1
    show(A1,t<13.35)
    if t<4.5:put(A1,3.30-.075*dip-mv*.2,-.5-.375*dip-mv)
    elif t<11.05:x,z,a=feed(k1);put(A1,x,z,a)
    elif t<11.95 and d<1.12:put(A1,4.38-d,0)
    else:
        u=max(0,t-(11.05+.62));put(A1,3.26-u*1.0,3.0*u-1.0*u*u,-u*430,-1.5*u)
    lit=t>=7.5;burn=R(t,8.5,9.4)
    show(P1,t<9.3);P1.scale=(1,1-.6*burn,1-.6*burn)
    bx=4.38+(lin(t,9.35,10.7)**1.7)*7;show(A1b,t<10.72)
    A1b.location=(bx-4.38 if t>9 else 0,0,0);A1b.rotation_euler=(max(0,bx-4.38)*2.2 if t>9 else 0,0,0)
    # патрон №2: досылается, участвует в быстром повторе
    show(A2,13.1<t and q<.75)
    if t<13.6:put(A2,3.30-.075*(1-lin(t,4.95,5.2)) ,-.5)
    elif q<.2:x,z,a=feed(k2);put(A2,x,z,a)
    elif d<1.12 and q<.32:put(A2,4.38-d,0)
    else:
        u=(q-.29)*2.2;put(A2,3.26-u*1.2,4.2*u-1.0*u*u,-u*430,-2*u)
    show(stack[0],t<=13.1) # №2 подменяет верхний патрон магазина
    show(P2,q<.15);b2=lin(q,.14,.24)**1.3*7;A2b.location=(b2,0,0);show(A2b,13.1<t and q<.235)
    if q>=.42: # ещё один патрон досылается на место
        x,z,a=feed(k3);e=stack[1];put(e,x,z,a);show(e,True)
    # огонь
    sp=lin(t,7.36,7.6)*(1-R(t,8.6,9.0));show(spark,sp>.01);spark.location=(4.45,-.01,0);spark.scale=(mix(.3,1.2,lin(t,7.4,8.4)),1.2,1.2);flaA.default_value=1
    g1=R(t,8.3,9.2)*(1-R(t,10.85,11.3));g2=lin(q,.13,.16)*(1-lin(q,.26,.36));ga=max(g1,g2)
    end=min(9.2,(bx if g1>=g2 else 4.38+b2)+.62)
    show(gasO,ga>.01);gasA.default_value=ga*.85;gasO.location=(4.56,.0,0);gasO.scale=(max(.05,end-4.56),1,1);show(gasC,False);gasW.default_value=t*2.5;flaW.default_value=t*4
    f=lin(t,10.32,10.42)*(1-R(t,10.6,10.95));f=max(f,lin(q,.2,.22)*(1-lin(q,.27,.36)));show(flash,f>.01);flash.location=(9.25,0,0);flash.scale=[.35+1.25*f]*3;flash.rotation_euler=(t*3,0,0)
    gl.energy=260*f+30*sp+60*ga;glO.location=(9.6,-.6,0) if f>.01 else (min(end,8.5) if ga>.3 else 4.6,-.5,.1)
    # ближняя половина
    o=s['open'];
    for h in near:
        h.location=(0,-2.2*min(1,o*2.5),13*o*o);show(h,o<.98)
    # камера
    x,z,D,az,el=path(CAM,t)
    kick=(math.sin(t*90)*.05*(f)) ;a,e=math.radians(az),math.radians(el);T=Vector((x+kick,0,z+kick))
    camO.location=T+Vector((math.sin(a)*math.cos(e),-math.cos(a)*math.cos(e),math.sin(e)))*D
    camO.rotation_euler=(T-camO.location).to_track_quat('-Z','Y').to_euler();cam.dof.focus_distance=D
# точки для подписей
def anchors():
    L=lambda o,p:o.matrix_world@Vector(p)
    P=dict(spring=L(magE,(3.35,-.2,-3.9)),round=L(A1,(.45,-.2,0)),slide=L(slideE,(5.9,-.05,.48)),barrel=Vector((7.6,0,.23)),trigger=L(trE,(.1,-.13,-.9)),sear=L(searE,(-.05,-.1,.1)),hammer=L(hamE,(0,-.1,.75)),pin=L(pinE,(3.79,0,.08)),
     muzzle=Vector((9.3,0,0)),
     primer=L(A1,(.04,0,-.05)),powder=L(A1,(.42,0,-.1)),bullet=L(A1b,(.95,-.1,0)),case=L(A1,(.5,-.1,0)),recoil=Vector((7.4,0,-.6)))
    out={}
    for k,p in P.items():c=world_to_camera_view(sc,camO,p);out[k]=[round(c.x,4),round(1-c.y,4)]
    return out

sc.render.engine='CYCLES';cy=sc.cycles;cy.samples=A.spp;cy.use_adaptive_sampling=True;cy.adaptive_threshold=.03;cy.use_denoising=True;cy.denoiser='OPENIMAGEDENOISE';cy.denoising_prefilter='FAST'
def pick_gpu():
    # auto: видеокарта, если есть, иначе процессор; gpu: без видеокарты — ошибка
    if A.device=='cpu':return None
    pr=bpy.context.preferences.addons['cycles'].preferences
    for b in ('OPTIX','CUDA','HIP','ONEAPI','METAL'):
        try:pr.compute_device_type=b
        except TypeError:continue # этой платформой не поддерживается
        pr.refresh_devices();g=[d for d in pr.devices if d.type==b]
        if g:
            for d in pr.devices:d.use=d.type==b
            return b+': '+', '.join(d.name for d in g)
    if A.device=='gpu':sys.exit('Видеокарта для Cycles не найдена: обновите драйвер или запустите с --device cpu')
gpu=None if A.labels else pick_gpu()
cy.device='GPU' if gpu else 'CPU';cy.denoising_use_gpu=bool(gpu)
if not A.labels:print('DEVICE',gpu or 'CPU',flush=True)
cy.max_bounces=5;cy.diffuse_bounces=2;cy.glossy_bounces=3;cy.transparent_max_bounces=6;cy.caustics_reflective=False;cy.caustics_refractive=False;cy.sample_clamp_indirect=4
sc.render.use_persistent_data=True;sc.render.resolution_x=A.w;sc.render.resolution_y=A.w*16//9;sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast';sc.view_settings.exposure=.5
sc.render.image_settings.file_format='JPEG';sc.render.image_settings.quality=95
os.makedirs(A.out,exist_ok=True);N=int(DUR*A.fps)
if A.labels:
    out=[]
    for f in range(N):apply(f/A.fps);bpy.context.view_layer.update();out.append(anchors())
    json.dump(out,open(A.out+'/labels.json','w'));sys.exit()
i,n=map(int,A.part.split('/'));fr=[int(float(x)*A.fps) for x in A.frames.split(',')] if A.frames else range(i,N,n)
import time
for f in fr:
    p=f'{A.out}/{f:04d}.jpg'
    if os.path.exists(p) and not A.frames:continue
    t0=time.time();apply(f/A.fps);sc.render.filepath=p;bpy.ops.render.render(write_still=True);print('FRAME',f,round(time.time()-t0,1),flush=True)
